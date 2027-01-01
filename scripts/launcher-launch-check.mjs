#!/usr/bin/env node
/**
 * THE LAUNCHER LAUNCHES ALL THREE, END TO END (Tynn #1058; beta.67's release condition: "the launcher with client, host
 * and browser working from it"). In a test VM only: the launcher-install rows (scripts/vm-launcher-install-linux.sh,
 * scripts/vm-launcher-install.ps1) run it on the fresh install they just made (the profile `both`), once Genie is open.
 * It asks the OS, never Genie, what runs, and photographs the screen as the person sees it:
 *
 *   1. the host: the launcher's record names a live genie-host whose executable is <code>/host/<build>/genie-host;
 *   2. a client window: a pid attached to the launcher (launcher.status `clients`), its executable
 *      <code>/client/<build>/genie-client, not the browser, with its window on screen -> launch-2-client-<os>.png;
 *   3. the Genie Browser, opened as the person opens it: the tray panel (#1514), opened as a click on the icon opens it
 *      (`launcher.trayPanel`), its words read in its own webview (`launcher.uiProbe`), photographed
 *      -> launch-3-tray-panel-<os>.png, and its "Open Genie Browser" clicked in the page (the item's own handler, which
 *      runs tray::act; the launcher answers these only with GENIE_LAUNCHER_TRAY_PROBE=1, which the row gives it). A NEW process runs `--genie-browser`, its executable the client's program at <build> (the browser
 *      component runs on the client's program, components.rs: its package carries no second copy of the app), its parent
 *      the launcher (never the host: a host that spawned Electron itself is what L4 removed), its window on screen
 *      -> launch-3-browser-<os>.png;
 *   4. side by side: the host and the client are the same pids as before the Browser opened, and all three are alive
 *      -> launch-4-side-by-side-<os>.png;
 *   5. the UI closed ("Just close the UI", the tray's "Close Genie window"): the client gone, the host and the launcher the
 *      same pids, the Browser closed as its window is -> launch-5-ui-closed-<os>.png; then the tray's "Open Genie Browser"
 *      opens a Browser window with no client running, started by the launcher, and starts no client window
 *      -> launch-5-browser-no-client-<os>.png;
 *   6. a host no client window has spoken to: stopped (launcher.stopHost) and started from the tray ("Start this
 *      computer's host") with the UI closed; the tray's "Open Genie Browser" still opens a Browser window, started by the
 *      launcher, and no client window -> launch-6-browser-fresh-host-<os>.png;
 *   7. the launch pad (#1515, `launcher.openPad`): its words (the greeting by the hour, the host's agents and uptime, Genie,
 *      the Genie Browser, Genie Apps, Updates, Settings) -> launch-pad-<os>.png; its Genie "Open" opens a client window and
 *      its Browser "Open" a Browser started by the launcher; the tray panel with two paired hosts listed
 *      -> launch-tray-panel-<os>.png; its "Start when I sign in" turns the logon setting over and back; its "Stop this
 *      computer's host" asks first (-> launch-7-stop-asks-<os>.png) and Cancel leaves the host running; with the UI
 *      closed its "Open Genie" opens a client window -> launch-7-panel-open-genie-<os>.png.
 *      The two screenshots named for the mockup are compared with sandbox/launcher-design/shots/direction-c-{pad,tray}.png.
 *
 *   node scripts/launcher-launch-check.mjs --code <code root> --data <data root> --build <build> --launcher <exe> --out <dir>
 * Prints `### launcher-launch=PASS|FAIL <why>`; exits 1 on a failure.
 */
import { existsSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newHostSince } from './host-record.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { WIN, OS, SYNC_MS, run, step, check, personKey, sleep, until, alive, executableOf, commandLine, processesNamed, parents, descends, shot, pressKey, wireCall, testMachineOrRefuse, leftClickLinuxTrayIcon, moveCursor, parsePpm, edgePixels, padEdgePixels, pngOf, quietDesktop, notifierNow, badFramesCause } from './launcher-row-lib.mjs';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const code = arg('code');
const data = arg('data');
const build = arg('build');
/** The installed launcher: <code>/launcher/<build>/genie on Linux, %LOCALAPPDATA%/Programs/Genie/Genie.exe on Windows. */
const launcherExe = arg('launcher');
run.name = 'launcher-launch';
run.out = arg('out') ?? join(process.cwd(), 'ci-out', 'launcher-install');
if (!code || !data || !build || !launcherExe) { console.error('usage: launcher-launch-check.mjs --code <code root> --data <data root> --build <build> --launcher <installed launcher> [--out <dir>]'); process.exit(2); }
testMachineOrRefuse('GENIE_LAUNCHER_ROWS');
const runtime = join(data, 'runtime');
const exe = (track, name) => join(code, track, build, WIN ? `${name}.exe` : name);
const samePath = (a, b) => (WIN ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);

/**
 * THE DESKTOP'S NOTIFICATIONS DISMISSED BEFORE A PHOTOGRAPH, AND KEPT OFF WHILE A WINDOW IS JUDGED. Omarchy's toasts are
 * drawn by its shell (quickshell), a layer above every window: run 1128-101943-c231fa photographed the tray panel under
 * four of them, and beta.68's gate (item 1215-173036-291009) failed step 7 under its four first-run toasts, which the
 * old D-Bus CloseNotification sweep "closed" without removing. quietDesktop (launcher-row-lib.mjs) waits out Omarchy's
 * first run, turns Do Not Disturb on and dismisses every toast through the shell's own IPC; the watch reads the toast
 * count on every frame, so a frame the desktop spoiled says so. Whether anything is still drawn over the panel is
 * measured, not assumed. GENIE_ROW_KEEP_NOTIFICATIONS=1 posts toasts and leaves them up: the red run.
 */
const KEEP_NOTIFICATIONS = process.env.GENIE_ROW_KEEP_NOTIFICATIONS === '1';
let notifierSaid = false;
function clearNotifications() {
    if (WIN) return;
    if (KEEP_NOTIFICATIONS) {
        // notify-send -u critical: drawn even under Do Not Disturb (Omarchy's Delivery.js), so the red run stays red.
        for (const n of [1, 2, 3]) {
            const r = spawnSync('notify-send', ['-u', 'critical', `A toast left up (${n})`, 'The red run: drawn over the tray panel'], { encoding: 'utf8', timeout: 5_000, env: { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}` } });
            console.log(`  (a toast posted and left up: exit ${r.status ?? r.error?.code})`);
        }
        notifierSaid = true;
        spawnSync('sleep', ['1']);
        return;
    }
    const q = quietDesktop();
    if (!notifierSaid || q.toasts !== 0) console.log(`  (notifications: ${q.said})`);
    notifierSaid = true;
}
function photograph(name) {
    clearNotifications();
    return shot(name);
}

/**
 * The windows a process shows on screen, as the window system says it: Hyprland's client list (mapped, not hidden) on
 * Linux; on Windows the process's visible top-level window (MainWindowHandle, non-zero only for a visible one) and its title.
 */
function windowsOf(pid) {
    if (!WIN) {
        const r = spawnSync('hyprctl', ['-j', 'clients'], { encoding: 'utf8', timeout: SYNC_MS });
        if (r.status !== 0) return { error: `hyprctl clients failed: ${String(r.stderr ?? r.error?.message ?? '').trim().slice(0, 120)}`, windows: [] };
        let list = [];
        try { list = JSON.parse(r.stdout); } catch { return { error: 'hyprctl clients said no JSON', windows: [] }; }
        return { error: null, windows: list.filter((c) => c.pid === pid && c.mapped !== false && c.hidden !== true).map((c) => ({ title: c.title, at: c.at, size: c.size })) };
    }
    try {
        const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$p = Get-Process -Id ${Number(pid)} -ErrorAction Stop; "$([int64]$p.MainWindowHandle)|$($p.MainWindowTitle)"`], { encoding: 'utf8', timeout: 60_000, windowsHide: true }).trim();
        const [handle, ...title] = out.split('|');
        return { error: null, windows: Number(handle) !== 0 ? [{ title: title.join('|'), handle: Number(handle) }] : [] };
    } catch (e) {
        return { error: `Get-Process ${pid}: ${String(e.message).slice(0, 120)}`, windows: [] };
    }
}
async function windowOnScreen(pid, ms) {
    let last = { error: null, windows: [] };
    const seen = await until(() => { last = windowsOf(pid); return last.windows.length > 0 ? last : null; }, ms, 1_000);
    return seen ?? last;
}
/**
 * The browser's own main process: its command line names --genie-browser, and its parent is no such process (a Chromium
 * child that carries the flag is under it). By parentage alone, so no command line is read in the wait.
 */
async function browserMains() {
    const found = (await processesNamed('--genie-browser')) ?? [];
    return found.filter((p) => !found.some((q) => q.pid === p.ppid));
}

/** What the launcher and the Browser said, on a failure: the launcher's spawn log for the Browser, and its own. */
function dumpLogs() {
    for (const f of ['genie-browser.log', 'genie-launcher.log', 'genie-launcher-ui.log']) {
        const p = join(data, 'logs', f);
        if (!existsSync(p)) { console.log(`--- ${p}: none`); continue; }
        const lines = readFileSync(p, 'utf8').split(/\r?\n/);
        console.log(`--- ${p} (last 40 lines)\n${lines.slice(-40).join('\n')}`);
    }
}
/**
 * Every live process running `program` (the client's: its window, the Browser, their Chromium children), by the OS's own
 * record of each process's executable: /proc/<pid>/exe on Linux, Win32_Process.ExecutablePath on Windows (the path given
 * in the environment, never quoted into the query). Not by command line: a needle in a command line read the running
 * client as absent (item 1128-044254-abfe17), so every "none" here rides on a positive control in the same run.
 */
function programsRunning(program) {
    if (!WIN) {
        const out = [];
        for (const name of readdirSync('/proc')) {
            if (!/^\d+$/.test(name)) continue;
            let target = '';
            try { target = readlinkSync(`/proc/${name}/exe`); } catch { continue; }
            if (target === program) out.push(Number(name));
        }
        return out;
    }
    try {
        const listed = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', '$p = $env:GENIE_ROW_PROGRAM; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -ieq $p } | ForEach-Object { $_.ProcessId }'], { encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, GENIE_ROW_PROGRAM: program } });
        return listed.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\d+$/.test(l)).map(Number);
    } catch (e) {
        console.log(`  (the process table could not be read: ${String(e.message).slice(0, 120)})`);
        return null;
    }
}
const clientPrograms = async () => (programsRunning(exe('client', 'genie-client')) ?? []).filter((p) => alive(p)).map((pid) => ({ pid }));
/** The Browser closed as its window is (SIGTERM; taskkill without /F), ended only when that does not close it. */
async function closeBrowser(pid) {
    if (!alive(pid)) return true;
    if (WIN) spawnSync('taskkill', ['/PID', String(pid)], { timeout: SYNC_MS, windowsHide: true });
    else { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    if (await until(() => !alive(pid), 20_000, 500)) return true;
    console.log(`  (the Browser ${pid} had to be ended)`);
    if (WIN) spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { timeout: SYNC_MS, windowsHide: true });
    else { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    return Boolean(await until(() => !alive(pid), 10_000, 500));
}

/**
 * THE TRAY PANEL AND THE LAUNCH PAD (#1514, #1515): what their pages say, read in their own webviews (`launcher.uiProbe`:
 * the page's innerText and its items, as it reported them after its last draw), never the launcher's model alone.
 */
const PANEL_WORDS = ['Genie', 'This computer’s host · running', 'Open Genie', 'Open Genie Browser', 'Hosts', 'This computer', 'Stop this computer’s host', 'Updates', 'Start when I sign in', 'Close Genie', 'Shut down everything'];
const panelText = (p) => String(p?.shown?.text ?? '');
/** innerText applies the page's CSS (the HOSTS label is upper case on screen): compared without case. */
const panelSays = (p, words) => panelText(p).toLowerCase().includes(words.toLowerCase());
const panelItem = (p, id) => (p?.shown?.items ?? []).find((i) => i.id === id) ?? null;
async function openSurface(method, surface) {
    const asked = await wireCall(runtime, method);
    if (!asked.ok) { console.log(`  ${method}: ${asked.reason}`); return null; }
    if (method === 'launcher.trayPanel') console.log(`  the panel's items (the launcher's model): ${JSON.stringify(asked.value?.items)}`);
    return until(async () => { const p = await wireCall(runtime, 'launcher.uiProbe', [{ surface }]); return p.ok && p.value?.open && p.value?.shown ? p.value : null; }, 20_000, 500);
}
const openPanel = () => openSurface('launcher.trayPanel', 'panel');
/**
 * A WINDOW OF THE LAUNCHER WORKED BY KEYBOARD ALONE (Tynn #1777): `key` is pressed, as the person's keyboard sends it to the
 * window in front, until the window's own page says the focus is on `id`; every action passed on the way is named.
 */
async function keysTo(surface, id, key = 'Tab', most = 14) {
    const passed = [];
    for (let i = 0; i < most; i++) {
        personKey(key);
        await sleep(400);
        const at = await wireCall(runtime, 'launcher.uiProbe', [{ surface }]);
        const on = at.ok && at.value?.focused?.surface === surface ? at.value.focused.id : null;
        passed.push(on);
        if (on === id) break;
    }
    check(passed.at(-1) === id, `by keyboard: ${key} reaches "${id}" in the ${surface}`, passed.join(' > '));
    return passed;
}
/**
 * THE PANEL IS ON SCREEN AND IN FRONT, BY THE WINDOW SYSTEM'S OWN WORD (not the page's, not the launcher's): Hyprland's
 * client list and active window on Linux; user32 on Windows (FindWindow "Genie tray": visible, topmost, the launcher's,
 * inside the work area against the taskbar). Its size is the page's own. With `click` (a real click on the tray icon), it
 * opened by that click, under the bar. A panel whose page loaded but whose window never showed fails here (the red run).
 */
function hypr(args) {
    const r = spawnSync('hyprctl', ['-i', '0', '-j', ...args], { encoding: 'utf8', timeout: SYNC_MS });
    try { return JSON.parse(r.stdout); } catch { return null; }
}
function winPanel() {
    const ps = join(run.out, 'panel-window.ps1');
    writeFileSync(ps, [
        'Add-Type @"',
        'using System; using System.Runtime.InteropServices;',
        'public static class GW {',
        '  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }',
        '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);',
        '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
        '  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);',
        '  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);',
        '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);',
        '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
        '  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
        '  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);',
        '  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);',
        '  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] public static extern int DwmGetWindowRect(IntPtr h, int a, out R v, int size);',
        '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);',
        '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);',
        '}',
        '"@',
        '[GW]::SetProcessDPIAware() | Out-Null',
        'Add-Type -AssemblyName System.Windows.Forms',
        // [NullString]::Value, not $null: PowerShell hands $null to a string parameter as "", and FindWindow("", …) matches no
        // class (run 1128-101927-62aca8 read a panel that was on screen as absent).
        "$h = [GW]::FindWindow([NullString]::Value, 'Genie tray')",
        "if ($h -eq [IntPtr]::Zero) { 'none'; exit 0 }",
        '$r = New-Object GW+R; [GW]::GetWindowRect($h, [ref]$r) | Out-Null',
        '$frame = "$($r.L),$($r.T)-$($r.Ri),$($r.B)"',
        '$v = New-Object GW+R; if ([GW]::DwmGetWindowRect($h, 9, [ref]$v, 16) -eq 0 -and $v.Ri -gt $v.L) { $r = $v }',
        '$p = [uint32]0; [GW]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null',
        '$wa = [System.Windows.Forms.Screen]::FromHandle($h).WorkingArea',
        '$over = @(); $o = [GW]::GetWindow($h, 3)',
        'while ($o -ne [IntPtr]::Zero) {',
        '  if ([GW]::IsWindowVisible($o)) {',
        '    $c = 0; [GW]::DwmGetWindowAttribute($o, 14, [ref]$c, 4) | Out-Null',
        '    $q = New-Object GW+R; [GW]::GetWindowRect($o, [ref]$q) | Out-Null',
        '    if ($c -eq 0 -and $q.Ri -gt $q.L -and $q.B -gt $q.T -and $q.L -lt $r.Ri -and $r.L -lt $q.Ri -and $q.T -lt $r.B -and $r.T -lt $q.B) {',
        '      $cn = New-Object System.Text.StringBuilder 256; [GW]::GetClassName($o, $cn, 256) | Out-Null',
        '      $tn = New-Object System.Text.StringBuilder 256; [GW]::GetWindowText($o, $tn, 256) | Out-Null',
        '      $over += "$($cn.ToString()) [$($tn.ToString())] $($q.L),$($q.T)-$($q.Ri),$($q.B)"',
        '    }',
        '  }',
        '  $o = [GW]::GetWindow($o, 3)',
        '}',
        '@{ visible = [GW]::IsWindowVisible($h); left = $r.L; top = $r.T; right = $r.Ri; bottom = $r.B; topmost = (([GW]::GetWindowLong($h, -20) -band 8) -ne 0); pid = $p; foreground = ([GW]::GetForegroundWindow() -eq $h); over = $over; frame = $frame; work = @{ left = $wa.Left; top = $wa.Top; right = $wa.Right; bottom = $wa.Bottom } } | ConvertTo-Json -Compress',
    ].join('\r\n'));
    const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    const out = String(r.stdout ?? '').trim();
    if (out === 'none') return { none: true };
    try { return JSON.parse(out.split(/\r?\n/).pop()); } catch { return { error: `${out.slice(0, 200)} ${String(r.stderr ?? '').slice(0, 200)}` }; }
}
async function panelOnScreen(label, page, click = null) {
    const want = { w: Number(page?.shown?.w ?? 0), h: Number(page?.shown?.h ?? 0) };
    if (!WIN) {
        let seen = null;
        await until(() => { const list = hypr(['clients']) ?? []; seen = list.find((c) => c.pid === launcherPidNow && c.title === 'Genie tray' && c.mapped !== false && c.hidden !== true) ?? null; return seen; }, 10_000, 500);
        console.log(`  ${label}: Hyprland lists the panel: ${JSON.stringify(seen && { at: seen.at, size: seen.size, floating: seen.floating, address: seen.address })}`);
        check(Boolean(seen), `${label}: the tray panel's window is on screen (Hyprland lists it mapped)`);
        if (!seen) return null;
        const active = hypr(['activewindow']);
        check(active?.address === seen.address, `${label}: the tray panel is in front (Hyprland's active window)`, `active ${active?.title} ${active?.address}`);
        check(seen.floating === true, `${label}: the tray panel floats over the tiled windows`);
        // The layers above the windows, for the record: Omarchy's are full-screen and mostly clear (its bar 1280x720,
        // its notifications a full-height strip: run 1128-103822-569d52), so their rectangles say nothing of what they draw.
        const meet = (x, y, w, h) => w > 0 && h > 0 && x < seen.at[0] + seen.size[0] && seen.at[0] < x + w && y < seen.at[1] + seen.size[1] && seen.at[1] < y + h;
        const layersMeeting = [];
        for (const m of Object.values(hypr(['layers']) ?? {})) for (const level of ['2', '3']) for (const l of m?.levels?.[level] ?? []) if (meet(l.x, l.y, l.w, l.h)) layersMeeting.push(`${l.namespace} ${l.x},${l.y} ${l.w}x${l.h}`);
        console.log(`  ${label}: layers above the windows whose rectangles meet the panel's: ${layersMeeting.join('; ') || 'none'}`);
        clearNotifications(); // dismissed (or, in the red run, fresh toasts posted) right before the panel is measured
        if (OVERLAY && label === 'step 7') overlayRaise(seen);
        // STILL WHOLE SECONDS AFTER IT OPENED (#788): on the Linux VM WebKitGTK drew the panel whole for ~4 s and then cut it
        // (its items emptied and rebuilt by the 2 s redraw; panel.html), and the edge check, reading at ~3-5 s, went red only some of the time. The
        // panel is watched from here until at least HOLD_MS after the launcher said it was shown, each change of its drawn
        // bounds logged with its time since then, and the edge check reads it at the end: a panel that comes apart in
        // those seconds fails every time, not by luck of timing.
        watchWindow(label, 'the tray panel', seen, edgePixels);
        const px = panelPixels(seen.at[0], seen.at[1], seen.size[0], seen.size[1]);
        keepSample(label, px);
        const toastsUp = notifierNow()?.toasts;
        check(px.ok && px.off <= px.n * 0.03, `${label}: nothing is drawn over the panel (its own edge pixels are its own colour)`, px.ok ? `${px.off} of ${px.n} edge pixels are not the panel's #100c28${px.first ? `, e.g. ${px.first}` : ''}${toastsUp ? `; the desktop's notifier draws ${toastsUp} toast(s) (omarchy-notifications)` : ''}` : px.why);
        check(Math.abs(seen.size[0] - want.w) <= 4 && Math.abs(seen.size[1] - want.h) <= 4, `${label}: the panel's window is its page's size`, `window ${seen.size}, page ${want.w}x${want.h}`);
        const mon = (hypr(['monitors']) ?? []).find((m) => m.focused) ?? {};
        const top = Number(mon.y ?? 0) + Number(mon.reserved?.[1] ?? 0);
        const right = Number(mon.x ?? 0) + Number(mon.width ?? 0) / Number(mon.scale || 1);
        const bottom = Number(mon.y ?? 0) + Number(mon.height ?? 0) / Number(mon.scale || 1);
        const left = Number(mon.x ?? 0);
        check(seen.at[0] >= left && seen.at[1] >= top && seen.at[0] + seen.size[0] <= right && seen.at[1] + seen.size[1] <= bottom, `${label}: the panel lies wholly on the screen, under the bar`, `panel ${seen.at} ${seen.size}, work ${left},${top}-${right},${bottom}`);
        if (click) {
            check(seen.at[1] >= top && seen.at[1] <= top + 24, `${label}: it opened just under the bar it was clicked in`, `top ${seen.at[1]}, the bar ends at ${top}`);
            const spans = click.x >= seen.at[0] - 8 && click.x <= seen.at[0] + seen.size[0] + 8;
            check(spans || seen.at[0] + seen.size[0] >= right - 24, `${label}: it opened by the click (over it, or against the screen's edge)`, `click ${click.x}, panel ${seen.at[0]}..${seen.at[0] + seen.size[0]}, screen right ${right}`);
        }
        return seen;
    }
    let w = null;
    await until(() => { w = winPanel(); return w?.visible ? w : null; }, 10_000, 1_000);
    console.log(`  ${label}: user32 says of "Genie tray": ${JSON.stringify(w)}`);
    check(w?.visible === true, `${label}: the tray panel's window is on screen (user32: visible)`);
    if (!w?.visible) return null;
    check(Number(w.pid) === launcherPidNow, `${label}: it is the launcher's window`, `pid ${w.pid}`);
    check(w.topmost === true, `${label}: the tray panel is in front (topmost)`);
    const k = (w.right - w.left) / Math.max(1, want.w);
    check(want.w > 0 && Math.abs((w.bottom - w.top) - want.h * k) <= 4, `${label}: the panel's window is its page's size`, `window ${w.right - w.left}x${w.bottom - w.top}, page ${want.w}x${want.h}`);
    const inside = w.left >= w.work.left && w.right <= w.work.right && w.top >= w.work.top && w.bottom <= w.work.bottom;
    check(inside && w.work.bottom - w.bottom <= 40, `${label}: it sits on the taskbar, inside the work area`, `panel ${w.left},${w.top}-${w.right},${w.bottom}, work ${JSON.stringify(w.work)}`);
    const overW = [].concat(w.over ?? []).filter(Boolean);
    check(overW.length === 0, `${label}: nothing is drawn over the panel (no visible window above it meets it)`, overW.join('; '));
    return w;
}
let launcherPidNow = 0;
/**
 * THE PANEL'S OWN PIXELS, AS PHOTOGRAPHED (Linux): its rectangle captured from the screen (grim -g), and every pixel of its
 * padding bands compared with its #100c28 (edgePixels, launcher-row-lib.mjs). The frame read is returned with them.
 */
function grab(x, y, w, h) {
    const r = spawnSync('grim', ['-g', `${x},${y} ${w}x${h}`, '-t', 'ppm', '-'], { maxBuffer: 32 * 1024 * 1024, timeout: SYNC_MS, encoding: 'buffer' });
    return r.status === 0 && r.stdout && r.stdout.length >= 16 ? parsePpm(r.stdout) : null;
}
function panelPixels(x, y, w, h) {
    const at = Date.now();
    const r = spawnSync('grim', ['-g', `${x},${y} ${w}x${h}`, '-t', 'ppm', '-'], { maxBuffer: 32 * 1024 * 1024, timeout: SYNC_MS, encoding: 'buffer' });
    if (r.status !== 0 || !r.stdout || r.stdout.length < 16) return { ok: false, why: `grim -g: exit ${r.status} ${String(r.stderr ?? '').slice(0, 120)}` };
    const img = parsePpm(r.stdout);
    if (!img) return { ok: false, why: 'not a PPM' };
    const e = edgePixels(img);
    return { ok: e.n > 0, why: 'no pixels read', ...e, img, at };
}
/**
 * THE FRAME THE CHECK READ, KEPT (#788): the exact pixels edgePixels judged, as <label>-panel-sampled-linux.png, and what
 * Hyprland said at that instant (its clients, its layers, whether animations run, the cursor) beside it as JSON. A red
 * result then shows what was over the panel, not a later screenshot.
 */
function keepSample(label, px) {
    const name = `${label.replace(/\s+/g, '-')}-panel-sampled-${OS}`;
    const said = { readAt: px.at ? new Date(px.at).toISOString() : null, edge: px.ok ? { n: px.n, off: px.off, first: px.first } : px.why, animations: hyprText(['getoption', 'animations:enabled']), cursor: hyprText(['cursorpos']), clients: hypr(['clients']), layers: hypr(['layers']) };
    try {
        if (px.img) writeFileSync(join(run.out, `${name}.png`), pngOf(px.img));
        writeFileSync(join(run.out, `${name}-hypr.json`), JSON.stringify(said, null, 1));
        console.log(`  ${label}: the frame the edge check read: ${name}.png (Hyprland at that instant: ${name}-hypr.json; animations: ${said.animations.replace(/\s+/g, ' ').slice(0, 60)})`);
    } catch (e) { console.log(`  ${label}: the sampled frame could not be kept: ${e.message}`); }
}
function hyprText(args) {
    const r = spawnSync('hyprctl', ['-i', '0', ...args], { encoding: 'utf8', timeout: SYNC_MS });
    return String(r.stdout || r.stderr || `exit ${r.status}`).trim();
}
/** How long after the launcher shows a window the row reads it (#788: the cut came at ~4 s). */
const HOLD_MS = 6_000;
/** GENIE_ROW_WATCH_MS=n (a probe): each window is watched for at least n ms (with GENIE_LAUNCHER_TICK_PROBE=1, through
 * several redraws of a changed model). */
const WATCH_MS = Number(process.env.GENIE_ROW_WATCH_MS || 0);
/** GENIE_ROW_PANEL_OVERLAY=1: the overlay probe (overlayMake, overlayRaise). */
const OVERLAY = process.env.GENIE_ROW_PANEL_OVERLAY === '1';
/** When the launcher last said this window (`the tray panel`, `the launch pad`) was shown: its own ui log, epoch ms; 0 when it did not say. */
/** The launcher's tick-probe lines for `name` logged from `from` to `to` (ms): the model changes the watch saw drawn. */
function ticksBetween(name, from, to) {
    try {
        return readFileSync(join(data, 'logs', 'genie-launcher-ui.log'), 'utf8').split('\n')
            .map((l) => /^(\d{13}) genie: (.+?): tick probe \d+: (.*)$/.exec(l))
            .filter((m) => m && m[2] === name && Number(m[1]) >= from && Number(m[1]) <= to)
            .map((m) => m[3]);
    } catch { return []; }
}
function shownAt(name) {
    try { const t = readFileSync(join(data, 'logs', 'genie-launcher-ui.log'), 'utf8').split('\n').filter((l) => l.includes(`${name} is shown`)).pop(); const ms = /^(\d{13})/.exec(t ?? ''); return ms ? Number(ms[1]) : 0; } catch { return 0; }
}
/**
 * WHOLE ON EVERY FRAME (#788): the window's rectangle grabbed every ~100 ms from here until at least HOLD_MS after the
 * launcher showed it (or GENIE_ROW_WATCH_MS), each frame judged by `judge` (edgePixels for the panel, padEdgePixels for
 * the pad) with the edge check's own 3%; each change of what it reads logged with its time since the window was shown.
 * Every frame must pass, not only the last; the worst one is kept as <label>-<window>-worst-linux.png.
 */
function watchWindow(label, name, seen, judge) {
    const tag = `${label.replace(/\s+/g, '-')}-${name.replace(/^the /, '').replace(/\s+/g, '-')}`;
    let w = watchOnce(label, name, seen, judge);
    // A FRAME THE DESKTOP SPOILED IS NAMED, AND THE WINDOW JUDGED AGAIN ON A QUIET DESKTOP (beta.68's gate): when every bad
    // frame was grabbed while the OS notifier drew toasts (its own count, read on each frame), they are dismissed and the
    // window is watched again; the second watch is what the check judges. A bad frame with no toast up is Genie's own and
    // fails at once. The red run (GENIE_ROW_KEEP_NOTIFICATIONS=1) is never watched again.
    if (w.cause.rewatch && !KEEP_NOTIFICATIONS) {
        if (w.worst) { try { writeFileSync(join(run.out, `${tag}-under-notifications-${OS}.png`), pngOf(w.worst.img)); } catch { /* the line still says it */ } }
        console.log(`  ${label}: ${name}: ${w.cause.bad} frame(s) over 3%, every one while the desktop's notifier drew toasts (omarchy-notifications; up to ${w.maxToasts}): dismissed, and watched again (${tag}-under-notifications-${OS}.png)`);
        clearNotifications();
        w = watchOnce(label, name, seen, judge);
    }
    const { frames, secs, bad, worst, cause } = w;
    if (worst && worst.e.off > 0) { try { writeFileSync(join(run.out, `${tag}-worst-${OS}.png`), pngOf(worst.img)); } catch { /* the check still says it */ } }
    // The positive control (GENIE_ROW_WATCH_MS: the row, its launcher given GENIE_LAUNCHER_TICK_PROBE): the model changed,
    // and was drawn, at least 3 times while it was watched; else "whole on every frame" proves nothing.
    if (WATCH_MS > 0) {
        const ticks = ticksBetween(name, w.t0, Date.now());
        check(ticks.length >= 3, `${label}: ${name}'s model changed while it was watched (${ticks.length} ticks)`, ticks.length ? ticks.join(', ') : 'no tick-probe line in the launcher\'s log: was it started with GENIE_LAUNCHER_TICK_PROBE=1?');
    }
    const who = cause.bad ? ` (${cause.underToasts} while the desktop's notifier drew toasts, up to ${w.maxToasts}; ${cause.withoutToasts} with none up or unread)` : '';
    check(frames > 1 && bad === 0, `${label}: ${name} stayed whole on every frame (${frames} frames over ${secs} s)`, bad ? `${bad} frame(s) over 3%${who}; the worst ${worst?.e.off} of ${worst?.e.n} at ${worst?.at}, e.g. ${worst?.e.first} (${tag}-worst-${OS}.png)` : `the worst ${worst?.e.off ?? 0} of ${worst?.e.n ?? 0}`);
}
/** One watch of a window (watchWindow): every frame judged, and the desktop notifier's toast count read with each. */
function watchOnce(label, name, seen, judge) {
    const shown = shownAt(name);
    const t0 = Date.now();
    const until = Math.min(t0 + 30_000, Math.max(t0 + 2_000, shown + HOLD_MS, t0 + WATCH_MS));
    const since = () => (shown ? `shown+${Date.now() - shown}ms` : `+${Date.now() - t0}ms`);
    const out = [];
    const judged = [];
    let last = '';
    let frames = 0;
    let bad = 0;
    let worst = null;
    let maxToasts = 0;
    do {
        const img = grab(seen.at[0], seen.at[1], seen.size[0], seen.size[1]);
        const e = img ? judge(img) : null;
        const toasts = notifierNow()?.toasts ?? null;
        if (toasts > maxToasts) maxToasts = toasts;
        frames++;
        judged.push(e ? { off: e.off, n: e.n, toasts } : null);
        const said = `${e ? `${e.off}/${e.n} off` : 'no frame'}${toasts ? `, ${toasts} toast(s) up` : ''}`;
        if (!e || e.off > e.n * 0.03) bad++;
        if (img && e && (!worst || e.off > worst.e.off)) worst = { img, e, at: since() };
        if (said !== last) out.push(`${since()} ${said}`);
        last = said;
        spawnSync('sleep', ['0.1']);
    } while (Date.now() < until);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`  ${label}: ${name} watched ${secs} s, ${frames} frames (window ${seen.at} ${seen.size}), each change: ${out.join('; ')}${shown ? '' : ' (the launcher\'s log gave no time it was shown)'}`);
    const n = judged.find(Boolean)?.n ?? 0;
    return { t0, frames, secs, bad, worst, maxToasts, cause: badFramesCause(judged, n * 0.03) };
}
/** The launch pad's pixels (Linux), as the panel's: watched and judged on every frame, its last frame kept. */
function padOnScreen(label) {
    if (WIN) return;
    const seen = (hypr(['clients']) ?? []).find((c) => c.pid === launcherPidNow && c.title === 'Genie' && c.mapped !== false && c.hidden !== true);
    check(Boolean(seen), `${label}: the launch pad's window is on screen (Hyprland lists it)`);
    if (!seen) return;
    clearNotifications();
    watchWindow(label, 'the launch pad', seen, padEdgePixels);
    const img = grab(seen.at[0], seen.at[1], seen.size[0], seen.size[1]);
    const e = img ? padEdgePixels(img) : null;
    try { if (img) writeFileSync(join(run.out, `${label.replace(/\s+/g, '-')}-pad-sampled-${OS}.png`), pngOf(img)); } catch { /* the check still says it */ }
    check(Boolean(e) && e.off <= e.n * 0.03, `${label}: nothing is drawn over the launch pad, and it is drawn whole (its own edge pixels are its own colour)`, e ? `${e.off} of ${e.n} edge pixels are not the pad's #0a0820${e.first ? `, e.g. ${e.first}` : ''}` : 'no frame');
}
/**
 * THE OVERLAY PROBE (GENIE_ROW_PANEL_OVERLAY=1, in a test VM): a terminal window floated where step 7's panel opens, made
 * BEFORE the panel (a window made after it takes the focus, and the panel closes when it loses the focus: item
 * 1215-081740-cd05e9), then raised over the panel without the focus (`alterzorder`) just before the edge check reads it.
 * The check must go red. Hyprland 0.56 reads `dispatch` as Lua (the launcher's own fit() speaks it so): each form is tried
 * and its answer logged.
 */
let overlay = null;
function hyprLua(name, forms, said) {
    for (const f of forms) {
        const r = spawnSync('hyprctl', ['-i', '0', 'dispatch', f], { encoding: 'utf8', timeout: SYNC_MS });
        const t = String(r.stdout || r.stderr).trim().replace(/\s+/g, ' ').slice(0, 80);
        said.push(`${name} ${f.split('(')[0]}: ${t}`);
        if (t === 'ok' || (t && !/error/i.test(t))) return true;
    }
    return false;
}
function overlayMake(x, y, w, h) {
    const term = ['foot', 'alacritty', 'kitty', 'ghostty'].find((t) => spawnSync('sh', ['-c', `command -v ${t}`], { timeout: SYNC_MS }).status === 0);
    if (!term) { console.log('  overlay probe: no terminal found'); return; }
    const title = 'genie-788-overlay';
    spawn(term, ['--title', title], { detached: true, stdio: 'ignore' }).unref();
    let win = null;
    for (let i = 0; i < 50 && !win; i++) { spawnSync('sleep', ['0.1']); win = (hypr(['clients']) ?? []).find((c) => c.title === title || c.initialTitle === title) ?? null; }
    if (!win) { console.log(`  overlay probe: ${term}'s window never showed`); return; }
    const sel = `address:${win.address}`;
    const said = [];
    if (!win.floating) hyprLua('float', [`hl.dsp.window.float({ action = "set", window = "${sel}" })`, `hl.dsp.window.float({ window = "${sel}" })`], said);
    hyprLua('size', [`hl.dsp.window.resize({ x = ${w}, y = ${h}, window = "${sel}" })`], said);
    hyprLua('move', [`hl.dsp.window.move({ x = ${x}, y = ${y}, window = "${sel}" })`], said);
    overlay = { sel, address: win.address, term };
    console.log(`  overlay probe: ${term} made at ${x},${y} ${w}x${h} before the panel: ${said.join('; ')}`);
}
function overlayRaise(seen) {
    if (!overlay) return;
    const said = [];
    hyprLua('raise', [`hl.dsp.window.alter_zorder({ zheight = "top", window = "${overlay.sel}" })`, `hl.dsp.window.alterzorder({ zheight = "top", window = "${overlay.sel}" })`, `hl.dsp.window.zorder({ position = "top", window = "${overlay.sel}" })`, `hl.dsp.window.pin({ action = "set", window = "${overlay.sel}" })`], said);
    spawnSync('sleep', ['0.5']);
    const meet = (c) => c.at[0] < seen.at[0] + seen.size[0] && seen.at[0] < c.at[0] + c.size[0] && c.at[1] < seen.at[1] + seen.size[1] && seen.at[1] < c.at[1] + c.size[1];
    const list = hypr(['clients']) ?? [];
    const over = list.filter((c) => c.address !== seen.address && c.floating && meet(c));
    console.log(`  overlay probe: ${said.join('; ')}; floating windows meeting the panel: ${over.map((c) => `"${c.title}" ${c.at} ${c.size} pinned ${c.pinned}`).join('; ') || 'none'}; the panel is ${list.some((c) => c.address === seen.address) ? 'still listed' : 'GONE (closed)'}; active: ${hypr(['activewindow'])?.title}`);
}
/** Mockup sample words that must never be in the panel unless the machine really has them (direction-c-tray.png). */
const MOCKUP_SAMPLES = ['Studio desktop', 'Build box', 'studio-desktop', 'build-box', 'asleep'];
/**
 * THE PANEL'S HOSTS ARE THIS MACHINE'S OWN: "This computer" (it has a host) and each address it paired with
 * (<runtime>/device-hosts.json, read here, not asked of the launcher), named by its address's host; nothing else. No
 * mockup sample word anywhere in it, and no label cut short.
 */
function panelHostsAreReal(label, page) {
    let paired = [];
    try { paired = JSON.parse(readFileSync(join(runtime, 'device-hosts.json'), 'utf8')).hosts ?? []; } catch { paired = []; }
    const nameOf = (u) => { try { return new URL(u.includes('://') ? u : `http://${u}`).hostname; } catch { return u; } };
    const want = ['This computer', ...paired.filter((u) => typeof u === 'string' && u).map(nameOf)];
    const got = (page?.shown?.items ?? []).filter((i) => String(i.id ?? '').startsWith('host:')).map((i) => i.name ?? i.label);
    console.log(`  ${label}: the machine's hosts ${JSON.stringify(want)}; the panel lists ${JSON.stringify(got)}`);
    check(JSON.stringify(got) === JSON.stringify(want), `${label}: the panel lists exactly this machine's hosts`, `machine ${JSON.stringify(want)}, panel ${JSON.stringify(got)}`);
    const text = panelText(page);
    const samples = MOCKUP_SAMPLES.filter((w) => text.includes(w));
    check(samples.length === 0, `${label}: the panel says none of the mockup's sample hosts`, samples.join(', '));
    check(Array.isArray(page?.shown?.clipped) && page.shown.clipped.length === 0, `${label}: no label of the panel is cut short`, JSON.stringify(page?.shown?.clipped));
}
/** Where the window system put the launcher's windows (Hyprland's own list; on Windows the screenshot says). */
function launcherWindows(pid) {
    if (WIN) return;
    const r = spawnSync('hyprctl', ['-j', 'clients'], { encoding: 'utf8', timeout: SYNC_MS });
    try { for (const c of JSON.parse(r.stdout).filter((c) => c.pid === pid)) console.log(`  window "${c.title}": at ${JSON.stringify(c.at)}, size ${JSON.stringify(c.size)}, floating ${c.floating}`); } catch { console.log('  (hyprctl clients said nothing)'); }
}

const fail = (why) => {
    dumpLogs();
    console.log(`### launcher-launch=FAIL ${why}`);
    process.exit(1);
};

// ---------------------------------------------------------------- 1. the host, from its own folder
step(1, 'the launcher started the host from its own folder');
const status = await wireCall(runtime, 'launcher.status');
if (!status.ok) fail(`launcher.status was not answered: ${status.reason}`);
const s = status.value;
console.log(`  launcher.status: launcher ${JSON.stringify(s.launcher)}, host ${JSON.stringify(s.host)}, clients ${JSON.stringify(s.clients)}, profile ${s.profile}`);
const launcherPid = Number(s.launcher?.pid);
launcherPidNow = launcherPid;
check(s.launcher?.running === true && alive(launcherPid), 'the launcher runs', `pid ${launcherPid}`);
check(samePath(executableOf(launcherPid), launcherExe), `the launcher is the installed one (${launcherExe})`, executableOf(launcherPid));
const readHost = () => { try { return JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')); } catch { return null; } };
const hostPid = Number(s.host?.pid), hostRun = readHost();
check(s.host?.running === true && alive(hostPid), 'the host runs, by the launcher\'s record', `pid ${hostPid}`);
const hostExe = executableOf(hostPid);
check(samePath(hostExe, exe('host', 'genie-host')), `genie-host runs from ${join(code, 'host', build)}`, hostExe);
console.log(`  genie-host's parent: ${parents().get(hostPid) ?? '(gone)'}`);

// ---------------------------------------------------------------- 2. a client window, attached to the launcher
step(2, 'a client window is open from the client\'s folder, attached to the launcher');
const attached = (Array.isArray(s.clients) ? s.clients : []).map(Number).filter((p) => alive(p));
check(attached.length > 0, 'a client is attached to the launcher (launcher.attach)', JSON.stringify(s.clients));
const clientPid = attached.find((p) => samePath(executableOf(p), exe('client', 'genie-client')) && !commandLine(p).includes('--genie-browser')) ?? null;
check(clientPid !== null, `an attached client runs ${exe('client', 'genie-client')}`, attached.map((p) => `${p}: ${executableOf(p)}`).join('; '));
if (clientPid === null) { photograph(`launch-2-client-${OS}.png`); fail(`no client window attached to the launcher runs from ${join(code, 'client', build)}`); }
const clientWin = await windowOnScreen(clientPid, 30_000);
check(clientWin.windows.length > 0, 'the client\'s window is on screen', clientWin.error ?? JSON.stringify(clientWin.windows));
photograph(`launch-2-client-${OS}.png`);

// ---------------------------------------------------------------- 3. the Genie Browser, from the tray's item
step(3, 'the Genie Browser opened from the tray\'s "Open Genie Browser"');
const before = new Set((await browserMains()).map((p) => p.key));
console.log(`  browser processes before: ${before.size ? [...before].join(', ') : 'none'}`);
const browserTrack = s.tracks?.browser;
check(browserTrack?.verified === true && browserTrack?.current === build, `the browser track ${build} is installed and verifies`, JSON.stringify(browserTrack));
// The tray panel (#1514), opened as a click on the icon opens it, its words read in its own webview, photographed, and its
// "Open Genie Browser" clicked in the page as a person clicks it.
const panel3 = await openPanel();
check(Boolean(panel3), 'the tray panel opened and its page said what it shows', panel3 ? '' : 'nothing within 20 s');
for (const words of PANEL_WORDS) check(panelSays(panel3, words), `the tray panel says "${words}"`, panelText(panel3));
check(panelItem(panel3, 'openBrowser')?.enabled === true, 'the tray panel offers "Open Genie Browser"', JSON.stringify(panel3?.items ?? null));
panelHostsAreReal('step 3', panel3);
await sleep(1_200);
await panelOnScreen('step 3', panel3);
photograph(`launch-3-tray-panel-${OS}.png`);
const acted = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel', click: 'openBrowser' }]);
check(acted.ok && acted.value?.clicked === true, 'the tray panel\'s "Open Genie Browser" was clicked', acted.ok ? JSON.stringify(acted.value?.clicked) : acted.reason);
check(Boolean(await until(async () => { const p = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel' }]); return p.ok && p.value?.open === false ? true : null; }, 10_000, 500)), 'the tray panel closed once its item was chosen, as a menu does');
const started = await until(async () => (await browserMains()).find((p) => !before.has(p.key)) ?? null, 30_000, 1_000);
check(Boolean(started), 'a new Genie Browser process started within 30 s', started ? `pid ${started.pid}: ${commandLine(started.pid)}` : 'none');
if (!started) {
    photograph(`launch-3-browser-${OS}.png`);
    fail('the tray\'s "Open Genie Browser" started no Genie Browser');
}
const browserPid = started.pid;
const browserExe = executableOf(browserPid);
check(samePath(browserExe, exe('client', 'genie-client')), `the Browser runs the client's program at ${build} (the browser component runs on it)`, browserExe);
check(existsSync(join(code, 'browser', build, '.complete')), `the browser track's own folder ${join(code, 'browser', build)} is complete`, (() => { try { return readdirSync(join(code, 'browser', build)).join(', '); } catch (e) { return e.code; } })());
check(started.ppid === launcherPid, 'the Browser\'s parent is the launcher', `ppid ${started.ppid}, launcher ${launcherPid}, host ${hostPid}`);
check(!descends(browserPid, hostPid, parents()), 'the Browser was not started by the host');
const browserWin = await windowOnScreen(browserPid, 45_000);
check(browserWin.windows.length > 0, 'the Browser\'s window is on screen', browserWin.error ?? JSON.stringify(browserWin.windows));
photograph(`launch-3-browser-${OS}.png`);

// ---------------------------------------------------------------- 4. the three, side by side
step(4, 'the host, the client and the Browser run side by side');
await sleep(5_000);
const after = await wireCall(runtime, 'launcher.status');
if (!after.ok) fail(`launcher.status was not answered after the Browser opened: ${after.reason}`);
check(Number(after.value.host?.pid) === hostPid && alive(hostPid), 'the host is the same pid, alive', `before ${hostPid}, after ${after.value.host?.pid}`);
check(alive(clientPid) && (after.value.clients ?? []).map(Number).includes(clientPid), 'the client is the same pid, alive and attached', `pid ${clientPid}, attached ${JSON.stringify(after.value.clients)}`);
check(alive(browserPid), 'the Browser is still running', `pid ${browserPid}`);
const winsNow = windowsOf(browserPid);
check(winsNow.windows.length > 0 && windowsOf(clientPid).windows.length > 0, 'the client\'s and the Browser\'s windows are both on screen');
photograph(`launch-4-side-by-side-${OS}.png`);

// ---------------------------------------------------------------- 5. the UI closed: the tray still opens the Browser
// "Just close the UI" (the tray's "Close Genie window", control::close_ui): every client goes, the host and the launcher
// stay. The Browser is closed too, as a person closes its window (a graceful end: SIGTERM, taskkill without /F). Then the
// tray's "Open Genie Browser" opens a Browser window with no client running: started by the launcher, its window on
// screen, and no client window started for it.
step(5, 'the UI closed (the host and the launcher left running), the tray opens the Genie Browser');
// The gauge first: it finds the client window that runs now, so "none" after is a measurement (RULES: a gauge that reads one).
const control5 = await clientPrograms();
check(control5.some((p) => p.pid === clientPid), 'the gauge finds the running client window (a positive control)', control5.map((p) => p.pid).join(', '));
const closed = await wireCall(runtime, 'launcher.trayAct', [{ action: 'closeUi' }]);
check(closed.ok, 'the tray\'s "Close Genie window" was chosen', closed.ok ? JSON.stringify(closed.value) : closed.reason);
const clientGone = await until(() => !alive(clientPid), 30_000, 500);
check(Boolean(clientGone), 'the client window closed', `pid ${clientPid}`);
check(await closeBrowser(browserPid), 'the Browser closed', `pid ${browserPid}`);
const quiet = await wireCall(runtime, 'launcher.status');
const clientsLeft = (await clientPrograms()).map((p) => p.pid);
check(quiet.ok && Number(quiet.value.host?.pid) === hostPid && alive(hostPid), 'the host is left running, the same pid', `before ${hostPid}, now ${quiet.ok ? quiet.value.host?.pid : quiet.reason}`);
check(quiet.ok && Number(quiet.value.launcher?.pid) === launcherPid && alive(launcherPid), 'the launcher is left running, the same pid');
check(quiet.ok && (quiet.value.clients ?? []).length === 0, 'no client is attached to the launcher', JSON.stringify(quiet.ok ? quiet.value.clients : null));
check(clientsLeft.length === 0, 'no client program runs (no window, no Browser)', clientsLeft.join(', '));
photograph(`launch-5-ui-closed-${OS}.png`);
const before5 = new Set((await browserMains()).map((p) => p.key));
const acted5 = await wireCall(runtime, 'launcher.trayAct', [{ action: 'openBrowser' }]);
check(acted5.ok, 'the tray\'s "Open Genie Browser" was chosen with no client running', acted5.ok ? JSON.stringify(acted5.value) : acted5.reason);
const started5 = await until(async () => (await browserMains()).find((p) => !before5.has(p.key)) ?? null, 30_000, 1_000);
check(Boolean(started5), 'a new Genie Browser process started within 30 s with no client running', started5 ? `pid ${started5.pid}` : 'none');
if (started5) {
    check(samePath(executableOf(started5.pid), exe('client', 'genie-client')), 'the Browser runs the client\'s program', executableOf(started5.pid));
    check(started5.ppid === launcherPid, 'the Browser\'s parent is the launcher', `ppid ${started5.ppid}, launcher ${launcherPid}, host ${hostPid}`);
    const win5 = await windowOnScreen(started5.pid, 45_000);
    check(win5.windows.length > 0, 'the Browser\'s window is on screen with no client running', win5.error ?? JSON.stringify(win5.windows));
}
const tree5 = parents();
const windowsNow = (await clientPrograms()).filter((p) => !(started5 && (p.pid === started5.pid || descends(p.pid, started5.pid, tree5))));
check(windowsNow.length === 0, 'no client window was started for it', windowsNow.map((p) => p.pid).join(', '));
check(alive(hostPid), 'the host is still the same pid', `pid ${hostPid}`);
photograph(`launch-5-browser-no-client-${OS}.png`);

// ---------------------------------------------------------------- 6. a host that never saw a client window
// The host stopped and started again with the UI closed (a person who stops and starts it from the tray; a logon that
// starts the host alone): no client window has told this host anything. The tray's "Open Genie Browser" still opens a
// Browser window. The stop is asked on the launcher's wire (launcher.stopHost): the tray's "Stop host" asks a question
// first, which a row cannot answer; the start is the tray's own "Start this computer's host".
step(6, 'the host restarted with no client, the tray opens the Genie Browser');
if (started5) check(await closeBrowser(started5.pid), 'the Browser from step 5 closed', `pid ${started5.pid}`);
const stopped = await wireCall(runtime, 'launcher.stopHost', [], 120_000);
check(stopped.ok, 'the host was stopped (launcher.stopHost)', stopped.ok ? JSON.stringify(stopped.value) : stopped.reason);
check(Boolean(await until(() => !alive(hostPid), 60_000, 500)), 'the old host is gone', `pid ${hostPid}`);
const startedHost = await wireCall(runtime, 'launcher.trayAct', [{ action: 'startHost' }]);
check(startedHost.ok, 'the tray\'s "Start this computer\'s host" was chosen', startedHost.ok ? JSON.stringify(startedHost.value) : startedHost.reason);
const fresh = await until(async () => { const st = await wireCall(runtime, 'launcher.status'); const now = newHostSince(hostRun, readHost(), alive); return st.ok && st.value.host?.running && now && Number(st.value.host.pid) === now.pid ? now.pid : null; }, 120_000, 1_000);
check(Boolean(fresh), 'a new host runs, started by the tray', fresh ? `pid ${fresh}` : 'none within 120 s');
if (fresh) check(samePath(executableOf(fresh), exe('host', 'genie-host')), `the new host runs from ${join(code, 'host', build)}`, executableOf(fresh));
const none6 = await clientPrograms();
check(none6.length === 0, 'no client program runs: no window has spoken to this host', none6.map((p) => p.pid).join(', '));
const before6 = new Set((await browserMains()).map((p) => p.key));
const acted6 = await wireCall(runtime, 'launcher.trayAct', [{ action: 'openBrowser' }]);
check(acted6.ok, 'the tray\'s "Open Genie Browser" was chosen', acted6.ok ? JSON.stringify(acted6.value) : acted6.reason);
const started6 = await until(async () => (await browserMains()).find((p) => !before6.has(p.key)) ?? null, 45_000, 1_000);
check(Boolean(started6), 'a new Genie Browser process started within 45 s for a host no window has spoken to', started6 ? `pid ${started6.pid}` : 'none');
if (started6) {
    check(started6.ppid === launcherPid, 'the Browser\'s parent is the launcher', `ppid ${started6.ppid}, launcher ${launcherPid}, host ${fresh}`);
    const win6 = await windowOnScreen(started6.pid, 45_000);
    check(win6.windows.length > 0, 'the Browser\'s window is on screen', win6.error ?? JSON.stringify(win6.windows));
}
const tree6 = parents();
const windows6 = (await clientPrograms()).filter((p) => !(started6 && (p.pid === started6.pid || descends(p.pid, started6.pid, tree6))));
check(windows6.length === 0, 'no client window was started for it', windows6.map((p) => p.pid).join(', '));
photograph(`launch-6-browser-fresh-host-${OS}.png`);

// ---------------------------------------------------------------- 7. the launch pad and the tray panel drive Genie
// The launch pad (#1515), the launcher's own window (`launcher.openPad`, as the panel's header opens it): its words read in
// its webview and photographed beside the mockup's; its Genie "Open" opens a client window and its Browser "Open" a
// Browser. Then the tray panel (#1514), with two paired hosts on its list (addresses in device-hosts.json, as pairing
// writes them; .invalid, so nothing is reached): its words, its photograph, its "Start when I sign in" turned over and
// back (the logon setting), its "Stop this computer's host" asking first (Cancel leaves the host as it was), and its
// "Open Genie" opening a client window with the UI closed.
step(7, 'the launch pad and the tray panel open Genie and the Genie Browser');
const hostNow = fresh ?? hostPid;
const pad = await openSurface('launcher.openPad', 'pad');
check(Boolean(pad), 'the launch pad opened and its page said what it shows', pad ? '' : 'nothing within 20 s');
const padText = String(pad?.shown?.text ?? '');
console.log(`  the launch pad says: ${padText.replace(/\s*\n\s*/g, ' | ')}`);
const hour = Number(pad?.shown?.hour);
const greeting = hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
check(padText.includes(greeting), `the launch pad greets by this computer's time of day ("${greeting}", hour ${hour})`, padText.split('\n')[1] ?? '');
for (const words of ['Everything is running.', 'This computer’s host', 'Running', 'Genie', 'Your workspaces and agents', 'Genie Browser', 'Browse alongside your agents', 'Genie Apps', 'Coming soon', 'Apps you add to Genie will show up here, ready to open.', 'Settings']) {
    check(padText.includes(words), `the launch pad says "${words}"`);
}
check(/(No agents working|\d+ agents? working) · up (less than a minute|\d+ min|\d+ hours?|\d+ days?)/.test(padText), 'the host card says its agents and its uptime, from the launcher', padText.match(/[^\n]*working[^\n]*/)?.[0] ?? '');
check(/Updates?( ready)?/.test(padText), 'the launch pad offers its updates');
check(Array.isArray(pad?.shown?.clipped) && pad.shown.clipped.length === 0, 'no label of the launch pad is cut short', JSON.stringify(pad?.shown?.clipped));
for (const id of ['openGenie', 'openBrowser', 'stopHost', 'updates', 'openSettings']) check(Boolean((pad?.shown?.items ?? []).find((i) => i.id === id && i.enabled !== false)), `the launch pad offers ${id}`);
launcherWindows(launcherPid);
padOnScreen('step 7');
await sleep(1_500);
photograph(`launch-pad-${OS}.png`);
// BY KEYBOARD ALONE (Tynn #1777): Tab to the pad's Updates and Enter opens them; there Tab to Check now and Space asks; back
// to the window's own Close, and Enter closes it. No pointer, and no handler called from outside.
const padKeys = await keysTo('pad', 'updates');
for (const id of ['openGenie', 'openBrowser', 'stopHost']) check(padKeys.includes(id), `by keyboard: Tab passes the pad's "${id}" on its way`);
photograph(`launch-keys-pad-${OS}.png`);
personKey('Enter');
const updatesOpen = async () => { const p = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'updates' }]); return p.ok && p.value?.open === true; };
check(Boolean(await until(updatesOpen, 20_000, 500)), 'by keyboard: Enter on Updates opened the Updates window');
await sleep(2_500);
const uiLog = () => { try { return readFileSync(join(data, 'logs', 'genie-launcher-ui.log'), 'utf8').split('the check failed').length; } catch { return 1; } };
const checkedAt = async () => { const v = await wireCall(runtime, 'launcher.updates'); return `${v.ok ? v.value?.checkedAt : v.reason} ${uiLog()}`; };
const checkedWas = await checkedAt();
await keysTo('updates', 'check');
photograph(`launch-keys-updates-${OS}.png`);
personKey('Space');
const checkedNow = await until(async () => { const now = await checkedAt(); return now !== checkedWas ? now : null; }, 60_000, 500);
check(Boolean(checkedNow), 'by keyboard: Space on Check now looked for updates', `before ${checkedWas}, after ${checkedNow}`);
await keysTo('updates', 'close', 'Back');
personKey('Enter');
check(Boolean(await until(async () => !(await updatesOpen()), 10_000, 300)), 'by keyboard: Enter on Close closed the Updates window');
await wireCall(runtime, 'launcher.openPad');
await sleep(800);
// The pad's Genie "Open": a client window, attached, on screen.
const padGenie = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'pad', click: 'openGenie' }]);
check(padGenie.ok && padGenie.value?.clicked === true, 'the launch pad\'s Genie "Open" was clicked');
const client7 = await until(async () => { const st = await wireCall(runtime, 'launcher.status'); const pids = (st.ok ? st.value.clients ?? [] : []).map(Number).filter((p) => alive(p) && samePath(executableOf(p), exe('client', 'genie-client'))); return pids[0] ?? null; }, 60_000, 1_000);
check(Boolean(client7), 'a client window opened from the launch pad, attached to the launcher', client7 ? `pid ${client7}` : 'none within 60 s');
if (client7) check((await windowOnScreen(client7, 30_000)).windows.length > 0, 'its window is on screen');
// The pad's Browser "Open": a new Browser, started by the launcher.
if (started6) check(await closeBrowser(started6.pid), 'the Browser from step 6 closed', `pid ${started6.pid}`);
const before7 = new Set((await browserMains()).map((p) => p.key));
await wireCall(runtime, 'launcher.openPad');
await sleep(1_000);
const padBrowser = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'pad', click: 'openBrowser' }]);
check(padBrowser.ok && padBrowser.value?.clicked === true, 'the launch pad\'s Genie Browser "Open" was clicked');
const started7 = await until(async () => (await browserMains()).find((p) => !before7.has(p.key)) ?? null, 45_000, 1_000);
check(Boolean(started7), 'a new Genie Browser started from the launch pad', started7 ? `pid ${started7.pid}` : 'none within 45 s');
if (started7) {
    check(started7.ppid === launcherPid, 'the Browser\'s parent is the launcher', `ppid ${started7.ppid}, launcher ${launcherPid}`);
    check((await windowOnScreen(started7.pid, 45_000)).windows.length > 0, 'the Browser\'s window is on screen');
}
await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'pad', close: true }]);
// The panel, with the client window and the Browser open and two paired hosts listed.
// On Linux as a person opens it: a left click on Genie's icon in Omarchy's Waybar tray (its drawer opened first). The
// desktop's notifications (which draw over every window) are dismissed first, so the photograph shows the panel whole.
clearNotifications();
if (OVERLAY && !WIN) overlayMake(892, 154, 200, 150); // over the left edge of where step 7's panel opens (972,34 300x406)
let panel7 = null;
let click7 = null;
if (!WIN) {
    click7 = await leftClickLinuxTrayIcon(async () => {
        panel7 = await until(async () => { const q = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel' }]); return q.ok && q.value?.open && q.value?.shown ? q.value : null; }, 5_000, 500);
        return Boolean(panel7);
    });
    check(Boolean(click7), "the tray panel opened from a left click on Genie's icon in the Waybar tray", click7 ? JSON.stringify(click7) : 'no icon in the drawer opened it');
}
if (!panel7) panel7 = await openPanel();
check(Boolean(panel7), 'the tray panel opened again');
console.log(`  the tray panel says: ${panelText(panel7).replace(/\s*\n\s*/g, ' | ')}`);
for (const words of [...PANEL_WORDS, 'agents keep running']) check(panelSays(panel7, words), `the tray panel says "${words}"`);
panelHostsAreReal('step 7', panel7);
if (!WIN && click7) {
    const at = (hypr(['clients']) ?? []).find((c) => c.pid === launcherPid && c.title === 'Genie tray');
    if (at) console.log(`  the pointer rests on the panel's edge: ${moveCursor(at.at[0] + at.size[0] - 3, at.at[1] + 3) ?? 'it could not be moved'}`);
}
await sleep(1_200);
await panelOnScreen('step 7', panel7, click7);
launcherWindows(launcherPid);
photograph(`launch-tray-panel-${OS}.png`);
// "Start when I sign in": the logon setting, turned over in place and back.
const logonFile = join(runtime, 'logon.json');
const logonOf = () => { try { return JSON.parse(readFileSync(logonFile, 'utf8')).setting === true; } catch { return false; } };
const logonWas = logonOf();
const toggleOn = () => wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel' }]).then((p) => (p.ok ? (p.value?.shown?.items ?? []).find((i) => i.id === 'logon')?.on : null));
const shownWas = await toggleOn();
check(shownWas === String(logonWas), 'the panel\'s "Start when I sign in" shows the logon setting', `shown ${shownWas}, setting ${logonWas}`);
await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel', click: 'logon' }]);
check(Boolean(await until(() => (logonOf() !== logonWas ? true : null), 10_000, 300)), '"Start when I sign in" turned the logon setting over', `was ${logonWas}, now ${logonOf()}`);
check(Boolean(await until(async () => ((await toggleOn()) === String(!logonWas) ? true : null), 10_000, 500)), 'the panel stayed open and shows the new setting');
await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel', click: 'logon' }]);
check(Boolean(await until(() => (logonOf() === logonWas ? true : null), 10_000, 300)), '"Start when I sign in" turned it back', `now ${logonOf()}`);
// The same by keyboard alone (Tynn #1777): Tab to it, Space turns it over, Space again turns it back.
await keysTo('panel', 'logon', 'Tab', 16);
photograph(`launch-keys-panel-${OS}.png`);
personKey('Space');
check(Boolean(await until(() => (logonOf() !== logonWas ? true : null), 10_000, 300)), 'by keyboard: Space turned "Start when I sign in" over', `now ${logonOf()}`);
personKey('Space');
check(Boolean(await until(() => (logonOf() === logonWas ? true : null), 10_000, 300)), 'by keyboard: Space turned it back', `now ${logonOf()}`);
// "Stop this computer's host" asks first, as the menu's did; Cancel leaves the host running.
await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel', click: 'stopHost' }]);
const asked7 = await until(async () => { const p = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel' }]); return p.ok && (p.value?.asking ?? []).length ? p.value.asking : null; }, 15_000, 500);
check(Array.isArray(asked7) && asked7.some((t) => t.startsWith('Stop this computer')), 'the panel\'s "Stop this computer\'s host" asks first', JSON.stringify(asked7));
await sleep(1_000);
photograph(`launch-7-stop-asks-${OS}.png`);
await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel', cancelAsks: true }]);
await sleep(2_000);
check(alive(hostNow), 'Cancel left the host running, the same pid', `pid ${hostNow}`);
// The panel's "Open Genie" with the UI closed: a client window.
const closed7 = await wireCall(runtime, 'launcher.trayAct', [{ action: 'closeUi' }]);
check(closed7.ok, 'the UI closed');
if (client7) check(Boolean(await until(() => !alive(client7), 30_000, 500)), 'the client window closed', `pid ${client7}`);
if (started7) await closeBrowser(started7.pid);
const panel7b = await openPanel();
check(Boolean(panel7b), 'the tray panel opened with the UI closed');
check(panelSays(panel7b, 'Close Genie') && panelItem(panel7b, 'closeUi')?.enabled === false, 'with no window open, "Close Genie" has nothing to close', JSON.stringify(panelItem(panel7b, 'closeUi')));
const panelGenie = await wireCall(runtime, 'launcher.uiProbe', [{ surface: 'panel', click: 'openGenie' }]);
check(panelGenie.ok && panelGenie.value?.clicked === true, 'the tray panel\'s "Open Genie" was clicked');
const client7b = await until(async () => { const st = await wireCall(runtime, 'launcher.status'); const pids = (st.ok ? st.value.clients ?? [] : []).map(Number).filter((p) => alive(p) && samePath(executableOf(p), exe('client', 'genie-client'))); return pids[0] ?? null; }, 60_000, 1_000);
check(Boolean(client7b), 'a client window opened from the tray panel, attached to the launcher', client7b ? `pid ${client7b}` : 'none within 60 s');
if (client7b) check((await windowOnScreen(client7b, 30_000)).windows.length > 0, 'its window is on screen');
photograph(`launch-7-panel-open-genie-${OS}.png`);

if (run.failures.length) fail(run.failures.join('; '));
console.log(`### launcher-launch=PASS the launcher's host (pid ${hostPid}) from ${join(code, 'host', build)}, a client window (pid ${clientPid}) attached to it from ${join(code, 'client', build)}, and the Genie Browser (pid ${browserPid}, parent the launcher ${launcherPid}) opened from the tray's item with its window on screen; the host and the client unchanged; with the UI closed the tray opened the Browser again (pid ${started5?.pid}) with no client, and for a host restarted with no client (pid ${started6?.pid})`);
