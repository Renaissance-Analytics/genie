#!/usr/bin/env node
/**
 * Tynn #1299: a machine opened through a share link is on the machine list until the link is over; two real Genies over the
 * relay, on a TEST MACHINE only.
 *   node scripts/shared-listed-cdp.mjs <out>
 * The person pastes the link, is let in, finds the machine under "Shared with you", and opens it again from there: with its
 * window open, and after closing it. Every press is a real mouse press. One state a picture.
 * `### shared-listed <check>=PASS|FAIL`, then `### shared-listed=`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { HOST_NAME, HOST_WORKSTATION, Page, twoGenies, until, WORKSPACE } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/shared-listed');
const LINK = `genie://workstation/open?id=${HOST_WORKSTATION}&workspace=${WORKSPACE}&name=${HOST_NAME}`;
const OTHER = 'private-notes';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const check = (ok, name, detail = '') => { console.log(`### shared-listed ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 420)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### shared-listed=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
setTimeout(() => { check(false, 'the-12-min-cap'); void over(); }, 12 * 60_000).unref();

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
const BUTTON = '[data-system-icon="Connect"]';
const ROW = `[data-tynn-workstations="shared"] [data-tynn-workstation-row="${HOST_WORKSTATION}"]`;
const MENU = (id) => {
    const menu = document.querySelector('[data-connect-menu]');
    if (!menu || menu.getBoundingClientRect().width === 0) return null;
    const row = menu.querySelector(`[data-tynn-workstation-row="${CSS.escape(id)}"]`);
    return {
        text: menu.innerText, asking: menu.querySelector('[data-tynn-refresh="working"], [data-tynn-workstations="loading"]') !== null,
        group: row?.closest('[data-tynn-workstations]')?.getAttribute('data-tynn-workstations') ?? null, heading: menu.querySelector('[data-tynn-workstations-heading="shared"]')?.textContent ?? null,
        canOpen: row?.querySelector('[data-action="open-workstation"]') != null,
    };
};
const menu = (p, ready = () => true, ms = 20_000) => until(async () => { const s = await p.evaluate(MENU, HOST_WORKSTATION); return s && !s.asking && ready(s) ? s : null; }, ms);
const openMenu = async (p, ready, ms) => { if (!(await p.evaluate(MENU, HOST_WORKSTATION))) await click(p, BUTTON); return menu(p, ready, ms); };
const closeMenu = async (p) => { if (await p.evaluate(MENU, HOST_WORKSTATION)) await click(p, BUTTON); await until(async () => (await p.evaluate(MENU, HOST_WORKSTATION)) === null, 5_000); };
/** The mouse goes off the button, so its tooltip does not lie over the menu; then the group's heading is what is drawn at its place. */
const headingSeen = async (p) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 600, button: 'none' });
    return (await until(() => p.evaluate(() => {
        const e = document.querySelector('[data-connect-menu] [data-tynn-workstations-heading="shared"]'), b = e?.getBoundingClientRect();
        return Boolean(b) && b.width > 0 && [b.left + 2, b.left + b.width / 2, b.right - 2].every((x) => { const top = document.elementFromPoint(x, b.top + b.height / 2); return top !== null && (e.contains(top) || top.contains(e)); }) && document.querySelector('[role="tooltip"]') === null;
    }), 5_000)) === true;
};
const theme = async (p, to) => {
    await p.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
    return until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
};
/** Every window of this Genie onto the other machine. */
const visits = async (g) => (await g.viewer.targets()).filter((t) => t.type === 'page' && decodeURIComponent(String(t.url)).includes(`remote=relay:${HOST_WORKSTATION}`));
async function visit(g) {
    const target = await until(async () => (await visits(g))[0], 60_000);
    if (!target) throw new Error('the window of the other machine never opened');
    const p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    return { p, id: target.id };
}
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
const SHOWN = () => ({
    connecting: document.querySelector('[data-relay-connecting]') !== null, problem: document.querySelector('[data-problem="connect"]')?.textContent ?? null,
    workspaces: [...new Set([...document.querySelectorAll('[data-workspace]')].map((e) => e.getAttribute('data-workspace')))].sort(), text: document.body.innerText,
});
const letIn = (g) => g.host.page.evaluate(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; });
/** Connected and drawn; the person at the other machine lets them in whenever they are asked. */
const connected = (g, p) => until(async () => { if (await letIn(g)) say('  the person there let them in'); const s = await p.evaluate(SHOWN); return !s.connecting && s.problem === null && s.workspaces.length > 0 ? s : null; }, 60_000, 700);
const words = (s) => JSON.stringify({ ...s, text: undefined });
/** What this device keeps of the machines it connected to, in either window. */
const kept = async (...pages) => (await Promise.all(pages.map((p) => p.evaluate(() => `${localStorage.getItem('genie.remote.hosts') ?? ''}${localStorage.getItem('genie.remote.tokens') ?? ''}`)))).join('');

try {
    const g = live = await twoGenies({
        out: OUT, say,
        host: { seed: (d) => {
            const other = join(d.home, OTHER);
            mkdirSync(other, { recursive: true });
            writeFileSync(join(d.runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: d.workspace }, { id: OTHER, path: other }]));
        } },
    });
    g.state.link = true; g.state.active = false;
    g.state.until = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await g.host.start(); await g.viewer.start();
    const mine = g.viewer.page;
    const whole = await until(async () => { const s = await g.host.page.evaluate(SHOWN); return s.workspaces.includes(OTHER) && s.workspaces.includes(WORKSPACE) ? s : null; }, 30_000);
    check(whole !== null, '0-CONTROL-the-other-machine-has-two-workspaces', words(whole ?? await g.host.page.evaluate(SHOWN)));

    await uncover(mine);
    // 1. BEFORE THE LINK.
    const before = await openMenu(mine);
    check(before !== null && before.group === null, '1-CONTROL-not-listed-before-the-link', JSON.stringify(before));

    // 2. THE LINK, PASTED AND OPENED.
    if (!(await until(() => g.relay.hosts.has(HOST_WORKSTATION), 90_000))) throw new Error('the host never reached the relay');
    g.state.active = true;
    await click(mine, '[data-action="paste-share-link"]');
    await click(mine, '[data-share-link-input]');
    await mine.send('Input.insertText', { text: LINK });
    await click(mine, '[data-action="open-share-link"]');
    let there = await visit(g);
    const first = await connected(g, there.p);
    check(first !== null && first.workspaces.includes(WORKSPACE) && !first.workspaces.includes(OTHER) && !first.text.includes(OTHER), '2-the-link-opens-its-one-workspace', words(first ?? await there.p.evaluate(SHOWN)));
    await there.p.shot(join(OUT, '2-the-window-of-the-link.png'));
    // First seen, then the key: a covered page takes no keys either, and its dialog would stay over everything after it.
    await uncover(mine);
    await mine.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mine.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    check((await until(() => mine.evaluate(() => document.querySelector('[data-share-link-input]') === null), 10_000)) === true, '2b-CONTROL-the-dialog-is-closed');

    // 3. ON THE LIST WHILE ITS WINDOW IS OPEN.
    const listed = await openMenu(mine, (s) => s.group !== null);
    check(listed?.group === 'shared' && listed.heading === 'Shared with you' && listed.canOpen && listed.text.includes(HOST_NAME), '3-listed-under-shared-with-you', JSON.stringify(listed ?? await mine.evaluate(MENU, HOST_WORKSTATION)));
    check(await headingSeen(mine), '3a-the-heading-can-be-seen');
    await mine.shot(join(OUT, '3-listed-dark.png'));
    check((await theme(mine, 'light')) === true, '3b-CONTROL-the-light-theme-is-on');
    await openMenu(mine, (s) => s.group !== null);
    check(await headingSeen(mine), '3c-the-heading-can-be-seen-in-light');
    await mine.shot(join(OUT, '3-listed-light.png'));
    await theme(mine, 'dark');

    // 4. OPEN WITH ITS WINDOW OPEN: that window, no second one.
    await openMenu(mine, (s) => s.canOpen);
    check(await click(mine, `${ROW} [data-action="open-workstation"]`), '4-CONTROL-open-was-pressed');
    await sleep(4_000);
    const same = await visits(g);
    check(same.length === 1 && same[0].id === there.id, '4b-open-uses-the-window-that-is-open', `${same.length} window(s)`);
    check((await connected(g, there.p)) !== null, '4c-it-is-still-connected');
    const front = await until(async () => (await there.p.evaluate('document.visibilityState')) === 'visible', 10_000);
    check(front === true, '4d-that-window-can-be-seen-again', process.platform === 'win32' ? 'it was minimised' : 'it stood beside the main one');
    say(`  the window has the focus: ${await there.p.evaluate('document.hasFocus()')}; seen: ${await there.p.evaluate('document.visibilityState')}`);

    // 5. NOT AMONG THE MACHINES THIS DEVICE REMEMBERS.
    const held = await kept(mine, there.p);
    check(!held.includes(HOST_WORKSTATION), '5-not-remembered', held);

    // 6. CLOSED, AND OPENED FROM THE LIST.
    await there.p.evaluate('setTimeout(() => window.close(), 50); true');
    check((await until(async () => (await visits(g)).length === 0, 20_000)) === true, '6-CONTROL-its-window-is-closed');
    there.p.close();
    check((await until(async () => (await mine.evaluate('document.visibilityState')) === 'visible', 15_000)) === true, '6a-CONTROL-the-main-window-is-seen');
    const minted = g.state.minted;
    await closeMenu(mine);
    const still = await openMenu(mine, (s) => s.canOpen);
    check(still?.group === 'shared', '6b-closed-it-is-still-listed', JSON.stringify(still));
    await click(mine, `${ROW} [data-action="open-workstation"]`);
    there = await visit(g);
    const again = await connected(g, there.p);
    check(again !== null && g.state.minted > minted, '6c-open-connects-again', `${words(again ?? await there.p.evaluate(SHOWN))} grants ${minted}, then ${g.state.minted}`);
    check(again !== null && again.workspaces.includes(WORKSPACE) && !again.workspaces.includes(OTHER) && !again.text.includes(OTHER) && JSON.stringify(again.workspaces) === JSON.stringify(first?.workspaces), '6d-as-the-one-workspace-again', words(again ?? {}));
    await there.p.shot(join(OUT, '6-opened-from-the-list.png'));
    check(!(await kept(mine, there.p)).includes(HOST_WORKSTATION), '6e-still-not-remembered');

    await uncover(mine);
    // 7. THE LINK IS CANCELLED, WITH THE MENU OPEN.
    const open = await openMenu(mine, (s) => s.group === 'shared');
    check(open !== null, '7-CONTROL-listed-with-the-menu-open');
    g.revoke();
    const gone = await until(async () => { const s = await mine.evaluate(MENU, HOST_WORKSTATION); return s && s.group === null ? s : null; }, 45_000);
    check(gone !== null, '7b-it-leaves-while-the-menu-is-open', JSON.stringify(gone ?? await mine.evaluate(MENU, HOST_WORKSTATION)));
    await mine.shot(join(OUT, '7-the-link-is-over.png'));
    await closeMenu(mine);
    const after = await openMenu(mine);
    check(after !== null && after.group === null, '7c-opened-again-it-is-not-there', JSON.stringify(after));
    check(!(await kept(mine)).includes(HOST_WORKSTATION), '7d-nothing-of-it-is-kept');
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) await live.viewer.page?.shot(join(OUT, 'at-the-failure.png')).catch(() => {});
}
await over();
