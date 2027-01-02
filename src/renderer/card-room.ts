/** What a card says of itself in the page: its answers, and the last thing that has to be in view before one of them is pressed, by its name. */
export const FOOT = '[data-card-foot],[data-question-foot]';
export const READ_END = '[data-read-end]';
/** The part of the page over the column that no card takes (9rem), a line of something more urgent with the gap under it (2.25rem), what of a long text stands
 *  over the answers at the least (six lines), and what does where what has to be read first is longer: the title with it. In px. */
export const KEPT_FREE = 144, LINE = 36, TEXT_AT_LEAST = 120, TEXT_BESIDE = 200;

/** What an open card needs in its column: the height of its answers, how far down it has to be read before them, and the least of that in view at once. */
export function cardRoom(box: HTMLElement): { readonly foot: HTMLElement | null; readonly high: number; readonly need: number; readonly reads: number; readonly end: HTMLElement | null } {
    const foot = box.querySelector<HTMLElement>(FOOT), high = foot?.getBoundingClientRect().height ?? 0, at = box.getBoundingClientRect(), end = box.querySelector<HTMLElement>(READ_END);
    const need = end ? end.getBoundingClientRect().bottom - at.top : at.height - high;
    return { foot, high, need, end, reads: end ? need : Math.min(need, TEXT_AT_LEAST) };
}
