import { describe, expect, it, vi } from 'vitest';
import { screenFor, sizer } from '../scripts/real-window.mjs';

/** The pictures of a check on Windows show the window a person has, or say that they do not (Tynn #1643). */
const answer = (after: string) => () => `${JSON.stringify({ before: '1024x768', answer: 0, after, modes: ['1024x768', after] })}\r\n`;
describe('the screen', () => {
    it('is answered as large as it is, and one that is smaller than asked is said', () => {
        const said: string[] = [], log = (l: string) => said.push(l);
        expect(screenFor(1920, 1080, { win: true, log, run: answer('1920x1080') })).toEqual({ width: 1920, height: 1080 });
        expect(screenFor(1920, 1080, { win: true, log, run: answer('1280x1024') })).toEqual({ width: 1280, height: 1024 });
        expect(screenFor(1920, 1080, { win: true, log, run: () => { throw new Error('no such mode'); } })).toBeNull();
        expect(said).toEqual(['SCREEN 1024x768 -> 1920x1080', expect.stringContaining('are not where a person has them'), 'SCREEN not changed: no such mode']);
    });
    it('is left alone on other systems', () => { const run = vi.fn(() => ''); expect([screenFor(1920, 1080, { win: false, run }), run.mock.calls.length]).toEqual([null, 0]); });
});
describe('the window', () => {
    const LARGE = { width: 1920, height: 1080 };
    const over = (widths: number[]) => {
        const sent: string[] = [], asked: unknown[][] = [];
        return { sent, asked, page: { send: async (method: string) => { sent.push(method); }, evaluate: async () => widths.shift() ?? 1025 }, main: { evaluate: async (_fn: unknown, ...args: unknown[]) => { asked.push(args); } }, settle: async () => {} };
    };
    it('is made that wide itself, and the page is given nothing', async () => {
        const w = over([1025, 1440]); const size = sizer({ ...w, win: true, screen: LARGE }); await size(1440);
        expect([w.sent, w.asked]).toEqual([['Emulation.clearDeviceMetricsOverride'], [[1440, 900]]]);
        expect(size.said()).toEqual({ ok: true, words: "Genie's window really was this wide: 1440; the page was only told so: none" });
    });
    it('is waited for: its page is there before the window is shown', async () => {
        const w = over([1440]); let asked = 0; const shownAfter = (times: number) => ({ evaluate: async () => { asked += 1; return asked > times ? 1440 : null; } });
        await sizer({ ...w, main: shownAfter(3), win: true, screen: LARGE })(1440);
        expect(asked).toBe(4);
        asked = 0; await expect(sizer({ ...over([]), main: shownAfter(Infinity), win: true, screen: LARGE })(1440)).rejects.toThrow('Genie shows no window');
    });
    it('that did not become so is a failure', async () => { await expect(sizer({ ...over([]), win: true, screen: LARGE })(1440)).rejects.toThrow('the window is 1025 wide, not 1440'); });
    it('CONTROL: without a screen for it the page is given its size', async () => {
        const w = over([]); await sizer({ ...w, win: true, screen: null })(480);
        expect([w.sent, w.asked]).toEqual([['Emulation.setDeviceMetricsOverride'], []]);
    });
    it('a width the screen has no room for does not pass, and the widths that were real are named', async () => {
        const w = over([1440, 480]), size = sizer({ ...w, win: true, screen: { width: 1600, height: 1200 } });
        await size(1920); await size(1440); await size(480);
        expect(size.said()).toEqual({ ok: false, words: "Genie's window really was this wide: 1440, 480; the page was only told so: 1920" });
        const low = sizer({ ...over([]), win: true, screen: { width: 1600, height: 800 } }); await low(1440);
        expect(low.said().ok).toBe(false);
    });
    it('on other systems the page is given its size, and that is how it is said', async () => {
        const size = sizer({ ...over([]), win: false, screen: null }); await size(1440);
        expect(size.said()).toEqual({ ok: true, words: 'the page was told its width: 1440' });
    });
});
