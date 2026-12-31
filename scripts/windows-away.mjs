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
