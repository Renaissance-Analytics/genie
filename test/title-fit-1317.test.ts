import { describe, expect, it } from 'vitest';
import { ALL_FITS, titleFit, type TitleWidths } from '../src/core/title-fit.js';

/**
 * THE TITLE BAR IN A NARROW WINDOW (Tynn #1317): what is drawn, and on which row, from measured widths. The widths are like
 * those of a real window; scripts/title-bar-cdp.mjs measures the drawn bar itself.
 */
const w = (over: Partial<TitleWidths> = {}): TitleWidths => ({ bar: 1440, controls: 138, mark: 18, word: 51, version: 90, icons: 232, place: 80, address: 200, end: 180, ...over });
// 18 + 12 + 232 + 51 = 313 for the icons with "Genie"; 12 + 80 for the place; 12 + 180 for the right end: 597, and 158 around it.
const NEEDS = 597 + 158;

describe('one row while it fits', () => {
    it('all of it in a wide window', () => { expect(titleFit(w())).toEqual({ second: null, word: true, version: true, address: true }); });

    it('to the last pixel, and a second row one pixel later', () => {
        expect(titleFit(w({ bar: NEEDS })).second).toBeNull();
        expect(titleFit(w({ bar: NEEDS - 1 })).second).toBe('end');
    });

    it('it is what is in it that decides, not the window: another machine at 1280 keeps one row with a short badge only', () => {
        expect(titleFit(w({ bar: 1280, end: 500 })).second).toBeNull();
        expect(titleFit(w({ bar: 1280, end: 760 })).second).toBe('end');
    });

    it('nothing measured yet: all of it on one row', () => { expect(titleFit(w({ bar: 0 }))).toEqual(ALL_FITS); });
});

describe('what goes, in this order', () => {
    const at = (bar: number) => { const f = titleFit(w({ bar })); return [f.version, f.address, f.second]; };
    it('the version, then the address, then a second row', () => {
        // Whole: 597 + 12 + 200 (address) + 90 (version) + 158.
        expect(at(1057)).toEqual([true, true, null]);
        expect(at(1056)).toEqual([false, true, null]);
        expect(at(NEEDS + 12 + 64)).toEqual([false, true, null]);
        expect(at(NEEDS + 12 + 63)[1]).toBe(false);
    });

    it('a short address that fits whole is kept, however short', () => {
        expect(titleFit(w({ bar: NEEDS + 12 + 40, address: 40, version: 0 })).address).toBe(true);
    });

    it('on two rows the version and the address use the room the first row has again', () => {
        const f = titleFit(w({ bar: 740 }));
        expect(f).toEqual({ second: 'end', word: true, version: false, address: true });
        expect(titleFit(w({ bar: 740, address: 60 })).version).toBe(true);
    });

    it('the word "Genie" goes only when the first row has no room for it beside the icons', () => {
        expect(titleFit(w({ bar: 313 + 158 })).word).toBe(true);
        expect(titleFit(w({ bar: 312 + 158 })).word).toBe(false);
    });
});

describe('what the second row holds', () => {
    it('the names go down as well when the first row has no room for them, and the address with them', () => {
        const f = titleFit(w({ bar: 480 }));
        expect(f.second).toBe('place');
        // The window's own buttons are over the first row only: 460 - 80 - 12 - 180 is room for the address.
        expect(f.address).toBe(true);
        expect(titleFit(w({ bar: 480, end: 320 })).address).toBe(false);
    });

    it('never an empty one', () => {
        for (const bar of [900, 480, 420, 300]) expect(titleFit(w({ bar, place: 0, end: 0 })).second, String(bar)).toBeNull();
    });
});
