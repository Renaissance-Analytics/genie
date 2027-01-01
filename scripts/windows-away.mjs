/**
 * EVERY WINDOW OF THE GENIES OF A ROW OFF THE SCREEN, or back, as a person puts them away; for rows on a TEST MACHINE, never a desktop.
 * Used by scripts/guest-mail-cdp.mjs and scripts/message-stays-cdp.mjs.
 */
import { spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32', sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every window of both Genies off the screen, or back; what each window's own page says of itself. */
export async function windowsAway(gone, pages, say = console.log) {
    if (WIN) spawnSync('powershell', ['-NoProfile', '-Command', `(New-Object -ComObject Shell.Application).${gone ? 'MinimizeAll' : 'UndoMinimizeAll'}()`], { timeout: 60_000 });
    else for (const p of pages) {
        const w = await p.send('Browser.getWindowForTarget').catch(() => null);
        if (w?.result?.windowId) await p.send('Browser.setWindowBounds', { windowId: w.result.windowId, bounds: { windowState: gone ? 'minimized' : 'normal' } }).catch(() => null);
    }
    await sleep(2_000);
    if (!WIN) {
        // Hyprland has no minimised window: one that is asked for goes to a workspace nobody sees, as its users do it.
        const hypr = (...a) => spawnSync('hyprctl', ['-i', '0', ...a], { encoding: 'utf8', timeout: 10_000 });
        const here = JSON.parse(hypr('-j', 'activeworkspace').stdout || '{}').name ?? '1';
        for (const c of JSON.parse(hypr('-j', 'clients').stdout || '[]').filter((x) => /genie/i.test(`${x.class} ${x.title}`))) {
            const r = hypr('dispatch', `hl.dsp.window.move({ workspace = "${gone ? 'special:away' : here}", follow = false, window = "address:${c.address}" })`);
            say(`  ${gone ? 'away' : 'back'}: ${c.title}: ${String(r.stdout || r.stderr).trim().slice(0, 100)}`);
        }
        await sleep(1_500);
        const left = JSON.parse(hypr('-j', 'clients').stdout || '[]').filter((x) => /genie/i.test(`${x.class} ${x.title}`));
        return left.length > 0 && left.every((x) => String(x.workspace?.name).startsWith('special') === gone);
    }
    const states = await Promise.all(pages.map((p) => p.evaluate('document.visibilityState')));
    const ps = spawnSync('powershell', ['-NoProfile', '-Command', "Add-Type 'using System;using System.Runtime.InteropServices;public class I{[DllImport(\"user32.dll\")]public static extern bool IsIconic(IntPtr h);}'; (Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match 'electron|genie' } | ForEach-Object { [I]::IsIconic($_.MainWindowHandle) }) -join ','"], { encoding: 'utf8', timeout: 60_000 }).stdout.trim();
    say(`  pages: ${states.join(', ')}; minimised: ${ps}`);
    return ps !== '' && ps.split(',').every((x) => (x === 'True') === gone);
}

/** The windows of the Genie on this debugger port that can be seen or are covered, and with a handle given: that one goes to the foreground. */
const FRONT = (port, handle) => `Add-Type 'using System;using System.Collections.Generic;using System.Runtime.InteropServices;public class Z{delegate bool E(IntPtr h,IntPtr p);
[DllImport("user32.dll")]static extern bool EnumWindows(E e,IntPtr p);[DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();
public static List<long> Of(int[] ids){var l=new List<long>();EnumWindows((h,p)=>{uint q;GetWindowThreadProcessId(h,out q);if(IsWindowVisible(h)&&!IsIconic(h)&&Array.IndexOf(ids,(int)q)>=0)l.Add(h.ToInt64());return true;},IntPtr.Zero);return l;}}'
${handle ? `[void][Z]::SetForegroundWindow([IntPtr]${handle}); Start-Sleep -Milliseconds 500; [Z]::GetForegroundWindow().ToInt64() -eq ${handle}` : `$ids = [int[]]@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match '--remote-debugging-port=${port}([^0-9]|$)' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { $_.ProcessId }); [Z]::Of($ids) -join ','`}`;
const powershell = (script) => { const r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 60_000 }); return String(r.stdout).trim() || `no answer: ${String(r.stderr).trim().slice(0, 200)}`; };

/**
 * On Windows a window that lies wholly behind another draws nothing, and its page is told that it is hidden and keeps the size it had. This brings the
 * window of `page`, of the Genie on this debugger port, to the front, and says how many pictures it draws in a second then. Only the foreground does it:
 * SetWindowPos answers True and the window stays where it was in the order (measured, Tynn #1718). A Genie can have several windows; the right one is the one
 * whose page draws. Elsewhere nothing is moved: the windows stand side by side.
 */
export async function inFront(port, page, say = console.log) {
    if (!WIN || await drawn(page) >= 10) return drawn(page);
    const handles = powershell(FRONT(port)).split(',').filter((h) => /^[0-9]+$/.test(h));
    for (const h of handles) {
        const there = powershell(FRONT(port, h));
        await sleep(1_500);
        const n = await drawn(page);
        say(`  window ${h} of the Genie on ${port} to the front: ${there}; the page draws ${n} pictures in a second`);
        if (n >= 10) return n;
    }
    say(`  none of the ${handles.length} windows on ${port} makes the page draw`);
    return 0;
}
/** How many pictures this page draws in a second: none where its window cannot be seen. */
export const drawn = (page) => page.evaluate(() => new Promise((done) => { let n = 0, on = true; const f = () => { if (!on) return; n += 1; requestAnimationFrame(f); }; requestAnimationFrame(f); setTimeout(() => { on = false; done(n); }, 1_000); }));
