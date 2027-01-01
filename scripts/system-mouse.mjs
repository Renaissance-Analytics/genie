/**
 * THE SYSTEM'S OWN MOUSE over Genie's window, its wheel (down) and one key (a), on a TEST MACHINE only. What the debugging protocol sends goes to the window's page and is never
 * captured as a real mouse is, so it cannot show what a drag does over another page, a hosted site (Tynn #1698). Places are the page's own.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { moveCursor, ydotool } from './launcher-row-lib.mjs';

const WIN = process.platform === 'win32';

export async function systemMouse(page) {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') throw new Error('refused: the mouse is moved only on CI or a test machine');
    // A window that is still finding its size would have the mouse beside what it is to take: the same twice, half a second apart.
    const sizes = () => page.evaluate(() => [window.innerWidth, window.innerHeight, window.outerWidth, window.outerHeight, window.screenX, window.screenY].join());
    for (let was = '', end = Date.now() + 15_000; ;) { const now = await sizes(); if (now === was) break; if (Date.now() > end) throw new Error(`the window goes on changing its size: ${was}, ${now}`); was = now; await new Promise((r) => setTimeout(r, 500)); }
    const [iw, ih, ow, oh, sx, sy, dpr] = await page.evaluate(() => [window.innerWidth, window.innerHeight, window.outerWidth, window.outerHeight, window.screenX, window.screenY, window.devicePixelRatio]);
    if (WIN) {
        const hand = (...args) => { execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/system-mouse.ps1'), ...args.map(String)], { encoding: 'utf8', timeout: 60_000 }); };
        const place = (x, y) => [(sx + (ow - iw) / 2 + x) * dpr, (sy + (oh - ih) + y) * dpr].map(Math.round);
        return { move: (x, y) => hand('move', ...place(x, y)), down: () => hand('down'), up: () => hand('up'), wheel: () => hand('wheel'), key: () => hand('key') };
    }
    // Hyprland knows where the window is; the page does not.
    const all = JSON.parse(spawnSync('hyprctl', ['-i', '0', '-j', 'clients'], { encoding: 'utf8' }).stdout), w = all.find((c) => /genie|electron/i.test(c.class + c.title));
    if (!w) throw new Error('Genie’s window is not on the screen');
    // Started now, its device is not there at once, and a press before that goes nowhere. This code presses nothing.
    ydotool(['click', '0x00']);
    const there = () => /ydotool/i.test(spawnSync('hyprctl', ['-i', '0', '-j', 'devices'], { encoding: 'utf8' }).stdout ?? '');
    for (const end = Date.now() + 15_000; !there();) { if (Date.now() > end) throw new Error('the mouse device did not appear'); await new Promise((r) => setTimeout(r, 100)); }
    const button = (code) => { const r = ydotool(['click', code]); if (r.status !== 0) throw new Error(`the mouse button: exit ${r.status} ${r.stderr ?? ''}`); };
    // Each goes all at once, onto what lies beside: many small steps would let an edge follow the pointer without ever leaving it.
    const rest = () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120); };
    const move = (x, y) => {
        if (!moveCursor(Math.round(w.at[0] + (x * w.size[0]) / iw), Math.round(w.at[1] + (y * w.size[1]) / ih))) throw new Error('the pointer did not move');
        rest();
    };
    const does = (args) => { const r = ydotool(args); if (r.status !== 0) throw new Error(`${args[0]}: exit ${r.status} ${r.stderr ?? ''}`); rest(); };
    return { move, down: () => button('0x40'), up: () => button('0x80'), wheel: () => does(['mousemove', '--wheel', '-x', '0', '-y', '-3']), key: () => does(['key', '30:1', '30:0']) };
}
