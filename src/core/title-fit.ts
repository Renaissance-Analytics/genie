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
 * A WINDOW ON ANOTHER MACHINE (Tynn #1737) has that machine's badge at its end, of one width, by the window's width alone. Its words come where
 * there is room for them beside all that may stand in the bar, there or not: the host's update first, which asks for something to be done,
 * then who has control. The widths are those of the real app, the larger of Linux and Windows; scripts/remote-buttons-still-cdp.mjs measures them.
 */
export const BADGES = [
    { width: 624, update: true, control: true, small: false },
    { width: 492, update: true, control: false, small: false },
    { width: 400, update: false, control: false, small: false },
    { width: 278, update: false, control: false, small: true },
] as const;
/**
 * The running flows there, also while none runs: one that starts or ends moves nothing. One of them, its Stop and how many more, each with a
 * place of its own.
 */
export const FLOWS_AWAY = 143;
/** With less room than this they are one button that lists them all, each with its Stop. */
export const FLOWS_LEAST = 84;
/** From this much room the workspace's name stands before them, or the address; less would say nothing. */
export const NAME_LEAST = 45;
/** With less than this, messages from other workstations are an icon there, and no names. */
export const OUTSIDE_LEAST = 160;
/** There, on one row, what stays free for both. */
export const PLACE_AWAY = NAME_LEAST + TITLE_GAP + FLOWS_AWAY;
/** The version there, with the gap before it: also while it is not known. */
export const VERSION_AWAY = 92;
/** What may stand between them and the badge, with the gaps: an account with what is used of it, or its logo beside an update of this Genie. */
export const WAITS_AWAY = 138;
/** The mark, the word and the icons there. */
export const TOOLS_AWAY = 276;
/**
 * From this much room all of that fits on one row with the plain badge; below it the right end has the whole second row. It is a window of
 * 1184 px on Windows, whose own buttons take the most.
 */
export const ONE_ROW_AWAY = TOOLS_AWAY + TITLE_GAP + PLACE_AWAY + WAITS_AWAY + BADGES[2].width;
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
    /** The badge of the other machine: how wide, and with which words. */
    readonly badge: (typeof BADGES)[number];
    /** In a window on another machine: the room of the name and of the flows, by the window's width alone. `name` 0: none is drawn. */
    readonly away: { readonly name: number; readonly flows: number } | null;
}

/** Nothing measured yet: one row, all of it. */
export const ALL_FITS: TitleFit = { second: null, word: true, version: true, address: true, place: PLACE_LEAST, badge: BADGES[0], away: null };

export function titleFit(w: TitleWidths): TitleFit {
    if (!(w.bar > 0)) return ALL_FITS;
    // The window's own buttons lie over the first row only.
    const first = w.bar - TITLE_PADDING - w.controls;
    const bare = w.mark + TITLE_GAP + w.icons;
    const word = bare + w.word + (w.away ? TITLE_GAP + PLACE_LEAST : 0) <= first;
    const tools = word ? bare + w.word : bare;
    const beside = first - tools - TITLE_GAP;
    if (w.away) {
        const second = first >= ONE_ROW_AWAY ? null : 'end';
        const free = (second === null ? first - TOOLS_AWAY - TITLE_GAP - PLACE_AWAY : w.bar - TITLE_PADDING) - WAITS_AWAY;
        const badge = BADGES.find((b) => b.width <= free) ?? BADGES[3];
        // What is left beside the flows, for the name and the version; never counted with what stands there now.
        const spare = (second === null ? free - badge.width + NAME_LEAST : beside - FLOWS_AWAY - TITLE_GAP);
        const version = word && spare - VERSION_AWAY >= NAME_LEAST, left = spare - (version ? VERSION_AWAY : 0), name = left >= NAME_LEAST ? Math.floor(left) : 0;
        const flows = Math.max(0, Math.min(FLOWS_AWAY, beside));
        return { badge, second, word, version, address: name >= ADDRESS_LEAST, place: name + (name > 0 ? TITLE_GAP : 0) + flows, away: { name, flows } };
    }
    const second = first >= ONE_ROW ? null : beside < PLACE_LEAST ? 'place' : w.end ? 'end' : null;
    const least = PLACE_LEAST + (w.flows > 0 ? TITLE_GAP + w.flows : 0);
    const spare = first - tools - (second === 'place' ? 0 : TITLE_GAP + (second === 'end' || !w.end ? PLACE_LEAST : OTHERS));
    return {
        badge: BADGES[0], away: null, second, word, version: spare >= w.version, address: w.address > 0 && w.room >= Math.min(w.address, ADDRESS_LEAST),
        // Never wider than its row, or it would begin a third.
        place: second === 'place' ? Math.min(least, Math.floor((w.bar - TITLE_PADDING) * 0.6)) : Math.min(least, Math.max(0, beside)),
    };
}

/** What the right end gives up, one after the other, while its names are cut as far as they go and it still has no room. */
export const TIGHTER = ['names', 'words', 'small', 'figures'] as const;
