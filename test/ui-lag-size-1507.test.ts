import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { onScreen, paneFor, placeStep, SPACER, UI_LAG_SIZES } from '../scripts/perf-lag/ui-lag-size.mjs';

/*
 * ui-lag COMPARES AT ONE TERMINAL SIZE (Tynn #1507). Its terminal grew from 43 to 64 columns with the page (Tynn #1306), and
 * its window had a quarter or a half of the screen by which windows an earlier row left open. Both changed what the row
 * measured on a machine that draws in software, with no change in how fast Genie draws.
 */
describe('the terminal of ui-lag has one size', () => {
    it('the pane is made smaller or larger by whole cells, and keeps what is left over beside the text', () => {
        // Measured on Linux: 512x508 px showed 63 columns and 33 rows, in cells of 7.8x15 px.
        const pane = paneFor({ pane: [512, 508], screen: [491.4, 495], cols: 63, rows: 33 }, { cols: 43, rows: 33 });
        expect(pane.width).toBeCloseTo(356, 5);
        expect(pane.height).toBe(508);
        expect(paneFor({ pane: [100, 100], screen: [80, 90], cols: 10, rows: 6 }, { cols: 12, rows: 5 })).toEqual({ width: 116, height: 85 });
    });
    it('a terminal that could not be measured is refused, not guessed', () => {
        expect(() => paneFor({ pane: [512, 508], screen: [0, 495], cols: 63, rows: 33 }, { cols: 43, rows: 33 })).toThrow('could not be measured');
        expect(() => paneFor({ pane: [512, 508], screen: [490, 495], cols: Number.NaN, rows: 33 }, { cols: 43, rows: 33 })).toThrow('could not be measured');
    });
});

describe('the window of ui-lag has one place among the others', () => {
    const want = { at: [647, 380], size: [621, 328] };
    const win = (pid: number, at: number[], size: number[], title = 'Genie') => ({ pid, title, at, size });
    const app = win(1, [12, 38], [621, 670]), half = win(2, [647, 38], [621, 670]), top = win(2, [647, 38], [621, 328]), placed = win(2, [647, 380], [621, 328]);
    it('a window put away is not on the screen', () => {
        const away = { ...app, workspace: { name: 'special:away' } }, here = { ...placed, workspace: { name: '1' } };
        expect(onScreen([away, here])).toEqual([here]);
    });
    it('alone or beside one window it gets an empty one, and is then shown again as the last of three', () => {
        expect(placeStep([win(2, [12, 38], [1256, 670])], 2, want).do).toBe('spacer');
        expect(placeStep([app, half], 2, want).do).toBe('spacer');
        expect(placeStep([app, top, win(2, [647, 380], [621, 328], SPACER)], 2, want).do).toBe('again');
        expect(placeStep([app, win(2, [647, 38], [621, 328], SPACER), placed], 2, want).do).toBe('placed');
    });
    it('beside the two windows smoke can leave, it already has its place', () => {
        expect(placeStep([app, win(1, [647, 38], [621, 328]), placed], 2, want).do).toBe('placed');
    });
    it('it stops, and says what it has, among more windows than that', () => {
        const small = win(2, [962, 380], [306, 328]);
        expect(placeStep([app, app, app, small], 2, want)).toEqual({ do: 'stop', why: 'its window is 306x328 at 962,380, not 621x328 at 647,380, with 3 other windows' });
        expect(placeStep([app, win(2, [647, 38], [621, 670], SPACER)], 2, want).do).toBe('wait');
    });
});

describe('the row uses them, and its limits did not move', () => {
    const row = readFileSync(new URL('../scripts/ui-lag-cdp.mjs', import.meta.url), 'utf8');
    const analyze = readFileSync(new URL('../scripts/perf-lag/ui-lag-analyze.mjs', import.meta.url), 'utf8');
    it('the sizes are those of 2.0.0-beta.69.1 in its gate', () => {
        expect(UI_LAG_SIZES).toEqual({
            linux: { main: { cols: 43, rows: 33 }, takeover: { cols: 37, rows: 19 }, tile: { at: [647, 380], size: [621, 328] } },
            win32: { main: { cols: 47, rows: 38 }, takeover: { cols: 139, rows: 42 }, tile: null },
        });
    });
    it('the window is placed before it is measured, and both terminals are sized before a slice', () => {
        const at = (text: string) => { const i = row.indexOf(text); expect(i, text).toBeGreaterThan(0); return i; };
        expect(at('await placeWindow();')).toBeLessThan(at('const box = await page.evaluate('));
        expect(at("await sizeTerminal(page, 'main');")).toBeLessThan(at('for (const [label, profiled] of [['));
        expect(at("await sizeTerminal(tk, 'takeover');")).toBeLessThan(at('const tkSlices = []'));
    });
    it('0.9 of the control, 10 ms, 100 ms', () => {
        expect(analyze).toMatch(/function capVerdict\(\{ below, past \}, \{ minRatio = 0\.9, maxFrameGapMs = 100, maxScriptOverMsPerS = 50,/);
        expect(analyze).toMatch(/function throughputVerdict\(\{ on, off \}, \{ minRatio = 0\.9,/);
        expect(analyze).toMatch(/function sliceVerdict\(\{ on, off \}, \{ p95SlackMs = 10, maxFrameGapMs = 100,/);
        expect(row).not.toMatch(/minRatio|p95SlackMs/);
    });
});
