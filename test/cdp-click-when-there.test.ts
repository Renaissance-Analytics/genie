import { describe, expect, it } from 'vitest';
import { clickWhenThere } from '../scripts/cdp-click-when-there.mjs';

/*
 * A ROW CLICKS THE UPDATE BUTTON ONCE IT IS THERE (gate 1217-012919-66af55, windows/migrate-single-install): the header's
 * update button was gone for a moment after What's new closed, and the row's one-shot click threw on null. The helper
 * asks again until the click happened, and says false when it never could.
 */
const page = (answers: Array<boolean | 'throw'>) => {
    let asked = 0;
    const evaluate = async (expression: string) => {
        asked++;
        expect(expression).toBe(CLICK);
        const a = answers[Math.min(asked - 1, answers.length - 1)];
        if (a === 'throw') throw new Error('page threw: Execution context was destroyed');
        return a;
    };
    return { evaluate, asked: () => asked };
};
const CLICK = '(() => { const b = document.querySelector("[data-update-chip]"); if (!b) return false; b.click(); return true; })()';

describe('clickWhenThere', () => {
    it('CONTROL: an element that is there is clicked at once, asked once', async () => {
        const p = page([true]);
        expect(await clickWhenThere(p.evaluate, CLICK, 2_000, 10)).toBe(true);
        expect(p.asked()).toBe(1);
    });

    it('an element that comes back a moment later is clicked (What\'s new had just closed)', async () => {
        const p = page([false, false, true]);
        expect(await clickWhenThere(p.evaluate, CLICK, 2_000, 10)).toBe(true);
        expect(p.asked()).toBe(3);
    });

    it('a page that throws while it navigates is asked again', async () => {
        const p = page(['throw', true]);
        expect(await clickWhenThere(p.evaluate, CLICK, 2_000, 10)).toBe(true);
        expect(p.asked()).toBe(2);
    });

    it('an element that never comes is false after the time given, never a throw', async () => {
        const p = page([false]);
        const started = Date.now();
        expect(await clickWhenThere(p.evaluate, CLICK, 200, 10)).toBe(false);
        expect(Date.now() - started).toBeGreaterThanOrEqual(190);
        expect(p.asked()).toBeGreaterThan(5);
    });
});
