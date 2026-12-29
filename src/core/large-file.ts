/**
 * A LARGE FILE IN FILES (Tynn #1488): above these sizes the editor leaves out what makes each key slow, and one line beside the
 * file says what is missing. The numbers come from measurements in the real window.
 */

/**
 * THE COLOURS cost by the pieces that are coloured, each an element of its own on the page: 50 KB of dense code has five times as many
 * as 50 KB of ordinary code, and is slower than 200 KB of it. At this many a key takes 0.25 to 0.5 s.
 */
export const COLOURS_MAX_PIECES = 15_000;
/** Above this many characters the text has no colours, and its pieces are not counted. */
export const COLOURS_MAX_CHARS = 100_000;
/**
 * A COMPARISON costs the old text's lines TIMES the new text's lines: above this product there is none, neither the marks of changed
 * lines nor Compare and Show diff. It is 3,000 lines each: with nearly as many, Compare took about 0.7 s when one line differed, and
 * it takes more when all do.
 */
export const COMPARE_MAX_CELLS = 9_000_000;
/** Above this many characters even plain text takes about a second for each key, and the line says so. */
export const SLOW_ABOVE_CHARS = 1_800_000;
/** Above this many characters the editor holds the window long enough to notice, so "Opening…" is on the screen before it begins. */
export const OPENING_ABOVE_CHARS = 50_000;
/** What was left out comes back only below this part of its limit, so that typing at the limit does not switch it to and fro. */
export const BACK_BELOW = 0.8;

export interface LeftOut {
    readonly colours: boolean;
    readonly marks: boolean;
    readonly slow: boolean;
}

export function lineCount(text: string): number {
    let n = 1;
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) n += 1;
    return n;
}

/** What a comparison of these two costs: it fills a table of all old lines times all new lines, even for equal texts. */
export const comparisonCells = (before: string, after: string): number => lineCount(before) * lineCount(after);

const over = (was: boolean, n: number, max: number): boolean => n > (was ? max * BACK_BELOW : max);

/** What is left out for a text of this size. `pieces`: its coloured pieces, 0 where they are not counted. `was` = what was left out for the SAME file until now, `null` = just opened. */
export function leftOut(was: LeftOut | null, size: { readonly chars: number; readonly pieces: number; readonly cells: number }): LeftOut {
    return {
        colours: over(was?.colours ?? false, size.chars, COLOURS_MAX_CHARS) || over(was?.colours ?? false, size.pieces, COLOURS_MAX_PIECES),
        marks: over(was?.marks ?? false, size.cells, COMPARE_MAX_CELLS),
        slow: over(was?.slow ?? false, size.chars, SLOW_ABOVE_CHARS),
    };
}

/** The line beside the file: only what this file would have had, and nothing about why. `null` = nothing is missing. */
export function leftOutWords(out: LeftOut, file: { readonly hasColours: boolean; readonly hasMarks: boolean; readonly editable: boolean }): string | null {
    const missing = [...(out.colours && file.hasColours ? ['colours'] : []), ...(out.marks && file.hasMarks ? ['change marks'] : [])];
    const said = [...(missing.length > 0 ? [`Shown without ${missing.join(' and ')}.`] : []), ...(out.slow && file.editable ? ['Typing is slow in a file this large.'] : [])];
    return said.length > 0 ? said.join(' ') : null;
}
