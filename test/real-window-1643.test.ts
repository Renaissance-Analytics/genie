import { describe, expect, it, vi } from 'vitest';
import { screenFor, sizer } from '../scripts/real-window.mjs';

/** The pictures of a check on Windows show the window a person has, or say that they do not (Tynn #1643). */
const answer = (after: string) => () => `${JSON.stringify({ before: '1024x768', answer: 0, after, modes: ['1024x768', after] })}\r\n`;
describe('the screen', () => {
    it('counts only when it is as large as was asked', () => {
        const said: string[] = [], log = (l: string) => said.push(l);
        expect(screenFor(1920, 1080, { win: true, log, run: answer('1920x1080') })).toBe(true);
        expect(screenFor(1920, 1080, { win: true, log, run: answer('1280x1024') })).toBe(false);
        expect(screenFor(1920, 1080, { win: true, log, run: () => { throw new Error('no such mode'); } })).toBe(false);
        expect(said).toEqual(['SCREEN 1024x768 -> 1920x1080', expect.stringContaining('are not where a person has them'), 'SCREEN not changed: no such mode']);
    });
    it('is left alone on other systems', () => { const run = vi.fn(() => ''); expect([screenFor(1920, 1080, { win: false, run }), run.mock.calls.length]).toEqual([false, 0]); });
});
describe('the window', () => {
    const over = (widths: number[]) => {
        const sent: string[] = [], asked: unknown[][] = [];
        return { sent, asked, page: { send: async (method: string) => { sent.push(method); }, evaluate: async () => widths.shift() ?? 1025 }, main: { evaluate: async (_fn: unknown, ...args: unknown[]) => { asked.push(args); } }, settle: async () => {} };
    };
    it('is made that wide itself, and the page is given nothing', async () => {
        const w = over([1025, 1440]); await sizer({ ...w, real: true })(1440);
        expect([w.sent, w.asked]).toEqual([['Emulation.clearDeviceMetricsOverride'], [[1440, 900]]]);
    });
    it('that did not become so is a failure', async () => { await expect(sizer({ ...over([]), real: true })(1440)).rejects.toThrow('the window is 1025 wide, not 1440'); });
    it('CONTROL: without a screen for it the page is given its size', async () => {
        const w = over([]); await sizer({ ...w, real: false })(480);
        expect([w.sent, w.asked]).toEqual([['Emulation.setDeviceMetricsOverride'], []]);
    });
});
