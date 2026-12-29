/**
 * WHAT OF THE TITLE BAR IS DRAWN, AND WHERE (Tynn #1317), from widths measured in the window, never from a fixed window width.
 *
 * One row while everything that must stay fits in it. Only then a second row, for what did not fit: first the right end (the
 * other machine's badge, the update, the account pills, the machine's name), then the workspace's name and the running flows as
 * well. What may go, goes in this order: the version, then the address, then the word "Genie". The icons and the names never go.
 */
export const TITLE_GAP = 12;
/** The bar's own padding, both sides together. */
export const TITLE_PADDING = 20;
/** An address with less room than this says nothing. */
export const ADDRESS_LEAST = 64;

/** Each in CSS pixels, as wide as it is when nothing is cut. 0 = not there. */
export interface TitleWidths {
    readonly bar: number;
    /** What the window's own buttons take at the right of the first row. */
    readonly controls: number;
    readonly mark: number;
    readonly word: number;
    readonly version: number;
    readonly icons: number;
    /** The workspace's name and the running flows. */
    readonly place: number;
    readonly address: number;
    /** The right end. */
    readonly end: number;
}
export interface TitleFit {
    /** What the second row begins with; null: there is one row. */
    readonly second: 'place' | 'end' | null;
    readonly word: boolean;
    readonly version: boolean;
    readonly address: boolean;
}

/** Nothing measured yet: one row, all of it. */
export const ALL_FITS: TitleFit = { second: null, word: true, version: true, address: true };

export function titleFit(w: TitleWidths): TitleFit {
    if (!(w.bar > 0)) return ALL_FITS;
    const row = w.bar - TITLE_PADDING;
    // The window's own buttons lie over the first row only.
    const first = row - w.controls;
    const bare = w.mark + TITLE_GAP + w.icons;
    const word = bare + w.word <= first;
    const tools = word ? bare + w.word : bare;
    const end = w.end > 0 ? TITLE_GAP + w.end : 0;
    const together = tools + TITLE_GAP + w.place;
    const second = together + end <= first || w.place + w.end === 0 ? null : together <= first ? 'end' : 'place';
    // What each row has left once everything that stays is in it.
    const left = first - (second === 'place' ? tools : second === 'end' ? together : together + end);
    const beside = (second === 'place' ? row - w.place - end : left) - TITLE_GAP;
    const address = w.address > 0 && beside >= Math.min(w.address, ADDRESS_LEAST);
    const taken = address && second !== 'place' ? TITLE_GAP + w.address : 0;
    return { second, word, version: left - taken >= w.version, address };
}
