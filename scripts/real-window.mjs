/**
 * GENIE'S WINDOW AS WIDE AS THE PICTURE SAYS (Tynn #1643). A page told to be 1440 wide in a window of 1025 has the window's own buttons where the
 * small window has them: on Windows they took 553 px of the title bar instead of 138, and it had two rows where a person sees one.
 *
 * On Windows the window itself is made that wide, on a screen large enough for it (scripts/screen-size.ps1; a test machine starts at 1024x768).
 * Where that cannot be, and on Linux, whose window is as large as its desktop makes it, the page is given its size as before.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const WIN = process.platform === 'win32';

/** Makes the screen that large; says whether it is. */
export function screenFor(width, height, { run = (args) => execFileSync('powershell.exe', args, { encoding: 'utf8', timeout: 120_000, windowsHide: true }), win = WIN, log = console.log } = {}) {
    if (!win) return false;
    let seen;
    try { seen = JSON.parse(run(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/screen-size.ps1'), '-Width', String(width), '-Height', String(height)]).trim().split('\n').at(-1)); }
    catch (error) { log(`SCREEN not changed: ${error instanceof Error ? error.message : String(error)}`); return false; }
    const [w, h] = seen.after.split('x').map(Number), ok = w >= width && h >= height;
    log(`SCREEN ${seen.before} -> ${seen.after}${ok ? '' : `, asked for ${width}x${height}: the page is given its size, and the window's own buttons are not where a person has them (it can be ${seen.modes.join(' ')})`}`);
    return ok;
}

/** In Genie's own window process: the size of what is in the window. */
const SIZE = (width, height) => {
    const { BrowserWindow } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron');
    const w = BrowserWindow.getAllWindows().find((x) => x.isVisible());
    if (w.isMaximized()) w.unmaximize();
    w.setMinimumSize(300, 300); w.setPosition(0, 0); w.setContentSize(width, height);
    return w.getContentBounds().width;
};

/**
 * `size(width, height)` for a check. `page` has `send` and `evaluate(fn, ...args)`, `main` (Genie's window process) `evaluate(fn, ...args)`.
 * `real`: the answer of `screenFor`. A window that did not become that wide is a failure, never a picture that shows something else.
 */
export function sizer({ page, main, real, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    return async (width, height = 900) => {
        if (!real) { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); return; }
        await page.send('Emulation.clearDeviceMetricsOverride');
        await main.evaluate(SIZE, width, height);
        let now = 0;
        for (let i = 0; i < 50; i++) { now = await page.evaluate(() => window.innerWidth); if (now === width) return; await settle(100); }
        throw new Error(`the window is ${now} wide, not ${width}`);
    };
}
