/**
 * GENIE'S WINDOW AS WIDE AS THE PICTURE SAYS (Tynn #1643). A page told to be 1440 wide in a window of 1025 has the window's own buttons where the
 * small window has them: on Windows they took 553 px of the title bar instead of 138, and it had two rows where a person sees one.
 *
 * On Windows the window itself is made that wide, on a screen large enough for it (scripts/screen-size.ps1; a test machine starts at 1024x768).
 * On Linux, whose window is as large as its desktop makes it, the page is given its size as before. So it is on Windows for a width its screen has no
 * room for, and then `said` names that width and is not `ok`: a picture of a window nobody has never passes for a real one.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const WIN = process.platform === 'win32';

/** Makes the screen that large; answers how large it then is, or `null` where it is left alone or does not say. */
export function screenFor(width, height, { run = (args) => execFileSync('powershell.exe', args, { encoding: 'utf8', timeout: 120_000, windowsHide: true }), win = WIN, log = console.log } = {}) {
    if (!win) return null;
    let seen;
    try { seen = JSON.parse(run(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/screen-size.ps1'), '-Width', String(width), '-Height', String(height)]).trim().split('\n').at(-1)); }
    catch (error) { log(`SCREEN not changed: ${error instanceof Error ? error.message : String(error)}`); return null; }
    const [w, h] = seen.after.split('x').map(Number), ok = w >= width && h >= height;
    log(`SCREEN ${seen.before} -> ${seen.after}${ok ? '' : `, asked for ${width}x${height}: in a wider window the page is given its size, and the window's own buttons are not where a person has them (it can be ${seen.modes.join(' ')})`}`);
    return { width: w, height: h };
}

/** In Genie's own window process: the size of what is in the window that shows the page at `here`; a question that waits has a window of its own. `null`: none is shown. */
const SIZE = (width, height, here) => {
    const { BrowserWindow } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron');
    const w = BrowserWindow.getAllWindows().find((x) => x.isVisible() && x.webContents.getURL() === here);
    if (!w) return null;
    if (w.isMaximized()) w.unmaximize();
    w.setMinimumSize(300, 300); w.setPosition(0, 0); w.setContentSize(width, height);
    return w.getContentBounds().width;
};

/**
 * `size(width, height)` for a check. `page` has `send` and `evaluate(fn, ...args)`, `main` (Genie's window process) `evaluate(fn, ...args)`.
 * `screen`: the answer of `screenFor`. A window that did not become that wide is a failure, never a picture that shows something else.
 * `size.said()`: the widths that were a real window's, and those that were not.
 */
export function sizer({ page, main, screen, win = WIN, settle = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
    const real = new Set(), given = new Set();
    const size = async (width, height = 900) => {
        if (!screen || screen.width < width || screen.height < height) { given.add(width); await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); return; }
        await page.send('Emulation.clearDeviceMetricsOverride');
        let now = 0, shown = true;
        for (let i = 0; i < 50; i++) {
            // Asked again each second: right after the screen has changed Windows may still hold the window to the size it had.
            // One that is not there yet, or goes to another page just now, is looked for at once.
            if (i % 10 === 0 || !shown) shown = await main.evaluate(SIZE, width, height, await page.evaluate(() => window.location.href)) !== null;
            if (!shown) { await settle(100); continue; }
            now = await page.evaluate(() => window.innerWidth); if (now === width) { real.add(width); return; } await settle(100);
        }
        if (!shown) throw new Error('Genie shows no window: one started with `windowsHide` stays hidden');
        throw new Error(`the window is ${now} wide, not ${width}`);
    };
    const list = (widths) => [...widths].sort((a, b) => b - a).join(', ') || 'none';
    size.said = () => ({ ok: !win || given.size === 0, words: win ? `Genie's window really was this wide: ${list(real)}; the page was only told so: ${list(given)}` : `the page was told its width: ${list(given)}` });
    return size;
}
