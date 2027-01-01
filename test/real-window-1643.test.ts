import { readFileSync } from 'node:fs';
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
    const LARGE = { width: 1920, height: 1080 }, HERE = 'http://genie.localhost:4100/index.html#genie://dashboard';
    const over = (widths: number[]) => {
        const sent: string[] = [], asked: unknown[][] = [];
        return { sent, asked, page: { send: async (method: string) => { sent.push(method); }, evaluate: async (fn: unknown) => (String(fn).includes('location.href') ? HERE : widths.shift() ?? 1025) }, main: { evaluate: async (_fn: unknown, ...args: unknown[]) => { asked.push(args); } }, settle: async () => {} };
    };
    it('is made that wide itself, and the page is given nothing', async () => {
        const w = over([1025, 1440]); const size = sizer({ ...w, win: true, screen: LARGE }); await size(1440);
        expect([w.sent, w.asked]).toEqual([['Emulation.clearDeviceMetricsOverride'], [[1440, 900, HERE]]]);
        expect(size.said()).toEqual({ ok: true, words: "Genie's window really was this wide: 1440; the page was only told so: none" });
    });
    it('is asked again while it is not so: Windows may still hold it to the screen as it was', async () => {
        const w = over([...Array<number>(12).fill(1024), 1440]); await sizer({ ...w, win: true, screen: LARGE })(1440);
        expect(w.asked).toEqual([[1440, 900, HERE], [1440, 900, HERE]]);
    });
    it('that is not shown is a failure, which says so', async () => {
        await expect(sizer({ ...over([1440]), main: { evaluate: async () => null }, win: true, screen: LARGE })(1440)).rejects.toThrow('Genie shows no window');
    });
    it('is the one the page is in, not the first there is: a question that waits has a window of its own', async () => {
        const made = (url: string) => ({ isVisible: () => true, isMaximized: () => false, setMinimumSize: vi.fn(), setPosition: vi.fn(), setContentSize: vi.fn(), getContentBounds: () => ({ width: 1440 }), webContents: { getURL: () => url } });
        const question = made('http://genie.localhost:4100/question.html'), main = made(HERE);
        const there = vi.spyOn(process, 'getBuiltinModule').mockReturnValue({ createRequire: () => () => ({ BrowserWindow: { getAllWindows: () => [question, main] } }) } as never);
        try { await sizer({ ...over([1440]), main: { evaluate: async (fn: (...a: unknown[]) => unknown, ...args: unknown[]) => fn(...args) } as never, win: true, screen: LARGE })(1440); } finally { there.mockRestore(); }
        expect([question.setContentSize.mock.calls, main.setContentSize.mock.calls]).toEqual([[], [[1440, 900]]]);
    });
    it('is not hidden by the check that starts Genie', () => { expect(readFileSync('scripts/title-bar-calm-cdp.mjs', 'utf8')).toMatch(/app = spawn[(].*windowsHide: false/); });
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
