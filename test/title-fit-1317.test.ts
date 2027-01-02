import { describe, expect, it } from 'vitest';
import { ALL_FITS, ONE_ROW, ONE_ROW_AWAY, PLACE_AWAY, PLACE_LEAST, TOOLS_AWAY, WAITS_AWAY, titleFit, type TitleWidths, FLOWS_AWAY, FLOWS_LEAST, NAME_LEAST, VERSION_AWAY } from '../src/core/title-fit.js';

/**
 * THE TITLE BAR IN A NARROW WINDOW (Tynn #1317): what is drawn, and on which row. How many rows is the window's width alone (Tynn #1643).
 * The widths are like those of a real window; scripts/title-bar-cdp.mjs measures the drawn bar itself.
 */
const w = (over: Partial<TitleWidths> = {}): TitleWidths => ({ bar: 1440, controls: 138, mark: 34, word: 51, version: 90, icons: 262, flows: 0, address: 200, room: 300, end: true, ...over });
const AROUND = 20 + 138;

describe('how many rows', () => {
    it('one from 860 px of room beside the window’s own buttons, two below', () => {
        expect([titleFit(w({ bar: ONE_ROW + AROUND })).second, titleFit(w({ bar: ONE_ROW + AROUND - 1 })).second]).toEqual([null, 'end']);
        expect(ONE_ROW).toBe(860);
        expect(titleFit(w({ bar: 1000, controls: 0 })).second).toBeNull();
        // The size Genie opens in on a small screen, with the window's own buttons in it: one row, as before (its bar is 36 px, scripts/smoke-cdp.mjs 11).
        for (const controls of [0, 137, 138, 144]) expect(titleFit(w({ bar: 1024, controls })).second, `${controls}`).toBeNull();
    });

    it('whatever comes, goes or grows in it: only the address and what is beside the flows give way', () => {
        for (const bar of [1440, 1000, 760, 480]) {
            const now = titleFit(w({ bar }));
            for (const over of [{ room: 0 }, { room: 900 }, { address: 900 }, { flows: 240, room: 0 }]) {
                const then = titleFit(w({ bar, ...over }));
                expect([then.second, then.word, then.version], `${bar} ${JSON.stringify(over)}`).toEqual([now.second, now.word, now.version]);
            }
        }
    });

    it('the names go down as well where the first row has no room for them beside the icons', () => {
        // 34 + 12 + 262 + 51 = 359 with "Genie"; 12 and 130 for the name.
        expect(titleFit(w({ bar: 359 + 12 + PLACE_LEAST + AROUND })).second).toBe('end');
        expect(titleFit(w({ bar: 359 + 12 + PLACE_LEAST + AROUND - 1 })).second).toBe('place');
    });

    it('never an empty one: a workspace’s own window has no right end', () => { expect(titleFit(w({ bar: 760, end: false })).second).toBeNull(); });
    it('nothing measured yet: all of it on one row', () => { expect(titleFit(w({ bar: 0 }))).toEqual(ALL_FITS); });
});

describe('what goes', () => {
    it('the version, by the width of the window', () => {
        expect([1440, 1280, 1100].map((bar) => titleFit(w({ bar })).version)).toEqual([true, true, false]);
        // On two rows it uses the room the first row has again.
        expect(titleFit(w({ bar: 760 })).version).toBe(true);
    });

    it('the address where it would say nothing; a short one that fits whole is kept', () => {
        expect([64, 63].map((room) => titleFit(w({ room })).address)).toEqual([true, false]);
        expect(titleFit(w({ room: 40, address: 40 })).address).toBe(true);
    });

    it('the word "Genie" only where the first row has no room for it beside the icons', () => {
        expect([359, 358].map((first) => titleFit(w({ bar: first + AROUND })).word)).toEqual([true, false]);
    });
});

describe('a window on another machine (Tynn #1737)', () => {
    const a = (over: Partial<TitleWidths> = {}) => titleFit(w({ away: true, ...over }));
    it('has its second row from a wider window on, and there is only the right end', () => {
        expect([a({ bar: ONE_ROW_AWAY + AROUND }).second, a({ bar: ONE_ROW_AWAY + AROUND - 1 }).second, a({ bar: 480 }).second, a({ bar: 384 }).second]).toEqual([null, 'end', 'end', 'end']);
    });
    it('a flow that starts changes nothing for what stands beside it', () => {
        for (const bar of [1600, 1440]) { expect(a({ bar, flows: 140 }).place).toBe(a({ bar }).place); expect(a({ bar }).place).toBeGreaterThanOrEqual(PLACE_AWAY); }
        for (const bar of [1280, 1024, 720, 480]) { const was = a({ bar }), now = a({ bar, flows: 140 }); expect([now.word, now.version, now.second]).toEqual([was.word, was.version, was.second]); }
    });
    it('the badge has as many words as fit beside all that may come, by the window’s width alone: the update first, then who has control', () => {
        for (const bar of [2000, 1600, 1440, 1280, 1024, 720, 480, 384]) {
            const was = a({ bar }).badge;
            // It never takes what may come beside it.
            const row = a({ bar }).second === null ? bar - AROUND - TOOLS_AWAY - 12 - PLACE_AWAY : bar - 20;
            if (!was.small) expect(was.width + WAITS_AWAY, `${bar}`).toBeLessThanOrEqual(row);
            for (const over of [{ flows: 300 }, { room: 0 }, { address: 900 }]) expect(a({ bar, ...over }).badge, `${bar}`).toBe(was);
        }
        expect([2000, 1440, 1024].map((bar) => a({ bar }).badge).every((b) => b.update && b.control)).toBe(true);
        // In between the update keeps its words: it asks for something.
        expect([1280, 720].map((bar) => a({ bar }).badge).map((b) => [b.update, b.control])).toEqual([[true, false], [true, false]]);
        expect(a({ bar: 480 }).badge.small).toBe(true);
    });
    it('the name and the flows have each their room, by the window’s width alone, and the first row never breaks', () => {
        for (const bar of [2000, 1600, 1440, 1280, 1204, 1100, 1024, 900, 800, 720, 640, 560, 480, 384]) {
            const was = a({ bar }), first = bar - AROUND;
            for (const over of [{ flows: 143 }, { flows: 30 }, { room: 0 }, { address: 900 }]) expect(a({ bar, ...over }), `${bar}`).toEqual(was);
            expect(was.place, `${bar}`).toBe(was.away!.name + (was.away!.name > 0 ? 12 : 0) + was.away!.flows);
            if (was.second === 'end' && was.away!.flows >= FLOWS_LEAST) expect(w().mark + 12 + w().icons + (was.word ? w().word : 0) + (was.version ? VERSION_AWAY : 0) + 12 + was.place, `${bar}`).toBeLessThanOrEqual(first);
            if (was.away!.name > 0) expect(was.away!.name, `${bar}`).toBeGreaterThanOrEqual(NAME_LEAST);
        }
        expect([1440, 1024].map((bar) => a({ bar }).away!.flows)).toEqual([FLOWS_AWAY, FLOWS_AWAY]);
    });
    it('CONTROL: a window on its own machine counts none of that', () => { for (const bar of [1440, 720]) expect(titleFit(w({ bar })).away).toBeNull(); });
    it('the word gives its room to them in the smallest window', () => { expect([a({ bar: 480 }).word, a({ bar: 720 }).word]).toEqual([false, true]); });
});

describe('the workspace’s name and the running flows', () => {
    it('have a least width, with the flows whole, and never more than their row', () => {
        expect(titleFit(w()).place).toBe(PLACE_LEAST);
        expect(titleFit(w({ flows: 200 })).place).toBe(PLACE_LEAST + 12 + 200);
        const narrow = titleFit(w({ bar: 660, flows: 200 }));
        expect([narrow.second, narrow.place]).toEqual(['end', 660 - AROUND - 359 - 12]);
        expect(titleFit(w({ bar: 480, flows: 400 })).place).toBeLessThan(460);
    });
});
