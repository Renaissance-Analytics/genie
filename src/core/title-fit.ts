/**
 * WHAT OF THE TITLE BAR IS DRAWN, AND ON WHICH ROW (Tynn #1317, #1643).
 *
 * How many rows it has is a matter of the window's width alone: one from `ONE_ROW` px of room, two below, never a third. So nothing on
 * the page under it moves when an account is read, runs out or offers another. What has no room gives way in its row: the version, the
 * address and the word "Genie" go, a name is cut with the whole of it on hover, and the right end takes its shorter words (`TIGHTER`).
 * Every icon and every button stays.
 */
export const TITLE_GAP = 12;
/** The bar's own padding, both sides together. */
export const TITLE_PADDING = 20;
/** An address with less room than this says nothing. */
export const ADDRESS_LEAST = 64;
/** From this much room beside the window's own buttons, one row: a window of 1024 has 867 px of it on Windows. */
export const ONE_ROW = 860;
/** What the workspace's name is left with, at least. */
export const PLACE_LEAST = 130;
/**
 * A window on another machine (Tynn #1737) holds that machine's badge as well, of one width. So it has one row from this much room only, and
 * below it the right end has the whole second row: what runs or waits on the first takes nothing from it.
 */
export const ONE_ROW_AWAY = 1240;
/** There, on one row, what stays free for the workspace's name and the running flows, also while none runs: one that starts moves nothing. */
export const PLACE_AWAY = 260;
/** On one row, what stays free for the place and the right end before the version may stand there: it does not come and go with them. */
const OTHERS = 640;

/** Each in CSS pixels, as wide as it is when nothing is cut. 0 = not there. */
export interface TitleWidths {
    readonly bar: number;
    /** What the window's own buttons take at the right of the first row. */
    readonly controls: number;
    readonly mark: number;
    readonly word: number;
    readonly version: number;
    readonly icons: number;
    /** The running flows, whose buttons are never cut. */
    readonly flows: number;
    readonly address: number;
    /** What is free where the address stands. */
    readonly room: number;
    /** There is a right end at all: a workspace's own window has none. */
    readonly end: boolean;
    /** It shows another machine. */
    readonly away?: boolean | undefined;
}
export interface TitleFit {
    /** What the second row begins with; null: there is one row. */
    readonly second: 'place' | 'end' | null;
    readonly word: boolean;
    readonly version: boolean;
    readonly address: boolean;
    /** The least width of the place: the workspace's name and the flows. */
    readonly place: number;
}

/** Nothing measured yet: one row, all of it. */
export const ALL_FITS: TitleFit = { second: null, word: true, version: true, address: true, place: PLACE_LEAST };

export function titleFit(w: TitleWidths): TitleFit {
    if (!(w.bar > 0)) return ALL_FITS;
    // The window's own buttons lie over the first row only.
    const first = w.bar - TITLE_PADDING - w.controls;
    const bare = w.mark + TITLE_GAP + w.icons;
    const word = bare + w.word + (w.away ? TITLE_GAP + PLACE_LEAST : 0) <= first;
    const tools = word ? bare + w.word : bare;
    const beside = first - tools - TITLE_GAP;
    const second = first >= (w.away ? ONE_ROW_AWAY : ONE_ROW) ? null : w.away ? 'end' : beside < PLACE_LEAST ? 'place' : w.end ? 'end' : null;
    const least = PLACE_LEAST + (w.flows > 0 ? TITLE_GAP + w.flows : 0);
    const spare = first - tools - (second === 'place' ? 0 : TITLE_GAP + (second === 'end' || !w.end ? PLACE_LEAST : OTHERS));
    return {
        second, word, version: spare >= w.version, address: w.address > 0 && w.room >= Math.min(w.address, ADDRESS_LEAST),
        // Never wider than its row, or it would begin a third.
        place: w.away && second === null ? PLACE_AWAY : second === 'place' ? Math.min(least, Math.floor((w.bar - TITLE_PADDING) * 0.6)) : Math.min(least, Math.max(0, beside)),
    };
}

/** What the right end gives up, one after the other, while its names are cut as far as they go and it still has no room. */
export const TIGHTER = ['names', 'words', 'small', 'figures'] as const;
