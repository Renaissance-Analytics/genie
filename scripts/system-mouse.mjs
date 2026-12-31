/**
 * THE SYSTEM'S OWN MOUSE over Genie's window, on a TEST MACHINE only. What the debugging protocol sends goes to the window's page and is never
 * captured as a real mouse is, so it cannot show what a drag does over another page, a hosted site (Tynn #1698). Places are the page's own.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { moveCursor, ydotool } from './launcher-row-lib.mjs';

const WIN = process.platform === 'win32';

export async function systemMouse(page) {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') throw new Error('refused: the mouse is moved only on CI or a test machine');
    const [iw, ih, ow, oh, sx, sy, dpr] = await page.evaluate(() => [window.innerWidth, window.innerHeight, window.outerWidth, window.outerHeight, window.screenX, window.screenY, window.devicePixelRatio]);
    if (WIN) {
        const hand = (...args) => { execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/system-mouse.ps1'), ...args.map(String)], { encoding: 'utf8', timeout: 60_000 }); };
        const place = (x, y) => [(sx + (ow - iw) / 2 + x) * dpr, (sy + (oh - ih) + y) * dpr].map(Math.round);
        return { move: (x, y) => hand('move', ...place(x, y)), down: () => hand('down'), up: () => hand('up') };
    }
    // Hyprland knows where the window is; the page does not.
    const all = JSON.parse(spawnSync('hyprctl', ['-i', '0', '-j', 'clients'], { encoding: 'utf8' }).stdout), w = all.find((c) => /genie|electron/i.test(c.class + c.title));
    if (!w) throw new Error('Genie’s window is not on the screen');
    // Started now, its device is not there at once, and a press before that goes nowhere. This code presses nothing.
    ydotool(['click', '0x00']);
    const there = () => /ydotool/i.test(spawnSync('hyprctl', ['-i', '0', '-j', 'devices'], { encoding: 'utf8' }).stdout ?? '');
    for (const end = Date.now() + 15_000; !there();) { if (Date.now() > end) throw new Error('the mouse device did not appear'); await new Promise((r) => setTimeout(r, 100)); }
    const button = (code) => { const r = ydotool(['click', code]); if (r.status !== 0) throw new Error(`the mouse button: exit ${r.status} ${r.stderr ?? ''}`); };
    // The first move after a press is heard where the press was, wherever it goes: so that one is a little one. Every other goes all at once, onto
    // what lies beside: many small steps would let an edge follow the pointer without ever leaving it.
    const rest = () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120); };
    let last = null, pressed = false;
    const move = (x, y) => {
        const from = last ?? [x, y];
        for (const part of pressed ? [0.1, 1] : [1]) {
            const at = [from[0] + (x - from[0]) * part, from[1] + (y - from[1]) * part];
            if (!moveCursor(Math.round(w.at[0] + (at[0] * w.size[0]) / iw), Math.round(w.at[1] + (at[1] * w.size[1]) / ih))) throw new Error('the pointer did not move');
            rest();
        }
        last = [x, y]; pressed = false;
    };
    return { move, down: () => { button('0x40'); pressed = true; }, up: () => button('0x80') };
}
