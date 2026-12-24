#!/usr/bin/env node
/**
 * Tynn #1305: a share link that opened takes its dialog with it, and no tooltip lies over an open title bar menu; two real
 * Genies over the relay, on a TEST MACHINE only.
 *   node scripts/title-bar-menus-cdp.mjs <out>
 * Every press is a real mouse press, and the mouse stays where it pressed. One state a picture.
 * `### title-bar-menus <check>=PASS|FAIL`, then `### title-bar-menus=`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { HOST_NAME, HOST_WORKSTATION, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/title-bar-menus');
const LINK = `genie://workstation/open?id=${HOST_WORKSTATION}&workspace=${WORKSPACE}&name=${HOST_NAME}`;
const NOT_ONE = 'genie://something-else/open?id=1';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### title-bar-menus ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    console.log(`### title-bar-menus=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-10-min-cap'); void over(); }, 10 * 60_000).unref();

// ── A PERSON'S HANDS ──
async function click(p, selector, ms = 20_000) {
    await closeWhatsNew((expression) => p.evaluate(expression));
    // Where it stands still: a menu's buttons move when Tynn's answer takes the place of "Asking Tynn...".
    const at = await until(() => p.evaluate(async (sel) => {
        const find = () => [...document.querySelectorAll(sel)].find((x) => x.getBoundingClientRect().width > 0 && !x.disabled);
        const was = find()?.getBoundingClientRect();
        await new Promise((done) => setTimeout(done, 250));
        const e = find();
        if (!was || !e) return null;
        const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
        if (was.x !== b.x || was.y !== b.y) return null;
        const top = document.elementFromPoint(x, y);
        return top && (e.contains(top) || top.contains(e)) ? { x, y } : null;
    }, selector), ms);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const theme = async (p, to) => {
    await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
    return until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
};
/** Windows PowerShell: the topmost Genie window is minimised, as a press on its own minimise button does it. */
const MINIMISE_TOP = `
Add-Type -Namespace W -Name U -MemberDefinition @'
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
'@
$h = [IntPtr]::Zero
do { $h = [W.U]::FindWindowEx([IntPtr]::Zero, $h, 'Chrome_WidgetWin_1', [NullString]::Value) }
while ($h -ne [IntPtr]::Zero -and (-not [W.U]::IsWindowVisible($h) -or [W.U]::IsIconic($h) -or [W.U]::GetWindowTextLength($h) -eq 0))
if ($h -eq [IntPtr]::Zero) { 'no window' } else { $null = [W.U]::ShowWindow($h, 6); "window $h minimised: " + [W.U]::IsIconic($h) }
`;
/**
 * Windows gives a page that another window covers wholly no presses at all (scripts/remembered-address-cdp.mjs). A small screen is
 * filled by each window, so the one that lies on `mine` is minimised, and `mine` must say it is seen before anything is pressed.
 */
async function uncover(mine) {
    if (process.platform !== 'win32') return;
    const visible = () => mine.evaluate('document.visibilityState === "visible"');
    if (await visible()) return;
    const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(MINIMISE_TOP, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    say(`  over the main window: ${(r.stdout || r.stderr || String(r.error)).trim().slice(0, 300)}`);
    await until(visible, 15_000);
    if (!(await visible())) throw new Error('the main window is covered, so nothing pressed there would count');
}
const move = (p, x, y) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
/** The mouse comes to rest on a button and nothing is pressed. */
async function hover(p, selector) {
    await move(p, 700, 600);
    const at = await p.evaluate((sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; }, selector);
    if (at) await move(p, at.x, at.y);
}
const escape = async (p) => { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
/** The tooltips a person sees, whether the menu is open, and which tooltip lies on it. */
const SEEN = (openSel) => {
    const drawn = (e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e); return b.width > 0 && s.display !== 'none' && s.visibility !== 'hidden' ? b : null; };
    const tips = [...document.querySelectorAll('[data-react-fancy-tooltip]')].filter(drawn);
    const open = [...document.querySelectorAll(openSel)].find(drawn), box = open ? drawn(open) : null;
    const over = box ? tips.filter((t) => { const b = t.getBoundingClientRect(); return b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top; }) : [];
    return { tips: tips.map((t) => t.textContent), open: box !== null, covering: over.map((t) => t.textContent), words: open?.innerText?.slice(0, 80) ?? null };
};
const DIALOG = () => { const f = document.querySelector('[data-share-link-input]'); return f ? { typed: f.value, words: f.closest('form').innerText } : null; };
const visits = async (g) => (await g.viewer.targets()).filter((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`));

try {
    const g = live = await twoGenies({ out: OUT, say });
    await g.host.start(); await g.viewer.start();
    const mine = g.viewer.page;
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');
    await uncover(mine);
    await closeWhatsNew((expression) => mine.evaluate(expression));

    // 1. EACH TITLE BAR BUTTON THAT OPENS A MENU: its tooltip first, then the menu with the mouse still there.
    const MENUS = [
        ['machines', '[data-system-icon="Connect"]', '[data-connect-menu]'],
        ['agent-inbox', '[data-system-icon="AgentInbox"]', '[data-inbox-drawer]'],
        ['gapps', '[data-feature="GApps"]', '[role="dialog"]'],
    ];
    for (const [name, button, menu] of MENUS) {
        await hover(mine, button);
        const tip = await until(async () => { const s = await mine.evaluate(SEEN, menu); return s.tips.length === 1 && !s.open ? s : null; }, 8_000);
        check(tip !== null, `1-CONTROL-${name}-has-its-tooltip`, JSON.stringify(tip ?? await mine.evaluate(SEEN, menu)));
        if (name === 'machines') await mine.shot(join(OUT, '1-the-tooltip.png'));
        await click(mine, button);
        await until(async () => (await mine.evaluate(SEEN, menu)).open, 10_000);
        await sleep(1_500);
        const s = await mine.evaluate(SEEN, menu);
        check(s.open && s.tips.length === 0 && s.covering.length === 0, `2-${name}-open-with-no-tooltip-over-it`, JSON.stringify(s));
        await mine.shot(join(OUT, `2-${name}-open.png`));
        if (name === 'machines') { await theme(mine, 'light'); await mine.shot(join(OUT, '2-machines-open-light.png')); await theme(mine, 'dark'); }
        await escape(mine);
        check((await until(async () => !(await mine.evaluate(SEEN, menu)).open, 8_000)) === true, `2b-CONTROL-${name}-closed`);
    }

    // 3. A LINK THAT FAILS: the dialog stays, with the reason and what was typed.
    await click(mine, '[data-system-icon="Connect"]');
    await click(mine, '[data-action="paste-share-link"]');
    await click(mine, '[data-share-link-input]');
    await mine.send('Input.insertText', { text: NOT_ONE });
    await click(mine, '[data-action="open-share-link"]');
    const refused = await until(async () => { const d = await mine.evaluate(DIALOG); return d && /link/i.test(d.words) && !d.words.includes('Checking') ? d : null; }, 15_000);
    check(refused !== null && refused.typed === NOT_ONE, '3-a-link-that-failed-stays-with-its-reason', JSON.stringify(refused ?? await mine.evaluate(DIALOG)));
    check((await visits(g)).length === 0, '3b-and-no-window-opened');
    await mine.shot(join(OUT, '3-a-link-that-failed.png'));

    // 4. A LINK THAT OPENS: the window is there, and the dialog is gone without a press.
    await click(mine, '[data-share-link-input]');
    await mine.evaluate(() => { document.querySelector('[data-share-link-input]').select(); });
    await mine.send('Input.insertText', { text: LINK });
    check((await mine.evaluate(DIALOG))?.typed === LINK, '4-CONTROL-the-link-is-typed');
    await click(mine, '[data-action="open-share-link"]');
    check((await until(async () => (await visits(g)).length === 1, 60_000)) === true, '4b-the-machine-has-its-window');
    const gone = await until(async () => (await mine.evaluate(DIALOG)) === null, 5_000);
    check(gone === true, '4c-the-dialog-is-gone', JSON.stringify(await mine.evaluate(DIALOG)));
    await uncover(mine);
    await mine.shot(join(OUT, '4-the-link-opened.png'));
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) await live.viewer.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
