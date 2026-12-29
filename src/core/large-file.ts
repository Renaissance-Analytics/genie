/**
 * A LARGE FILE IN FILES (Tynn #1488): above these sizes the editor leaves out what makes each key slow, and one line beside the
 * file says what is missing. The numbers come from measurements in the real window.
 */

/** Above this many characters the text has no colours. */
export const COLOURS_MAX_CHARS = 100_000;
/** The marks of changed lines cost the old text's lines TIMES the new text's lines: above this product there are none. */
export const MARKS_MAX_CELLS = 4_000_000;
/** The same product, for a comparison somebody asks for once (Compare, Show diff). */
export const COMPARE_MAX_CELLS = 16_000_000;
/** Above this many characters even plain text takes about a second for each key, and the line says so. */
export const SLOW_ABOVE_CHARS = 2_000_000;
/** What was left out comes back only below this part of its limit, so that typing at the limit does not switch it to and fro. */
export const BACK_BELOW = 0.8;
