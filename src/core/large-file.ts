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
 * A COMPARISON costs the old text's lines TIMES the new text's lines: above this product there is none, neither Compare nor Show diff.
 * It is 3,000 lines each: with nearly as many, Compare took about 0.7 s when one line differed, and it takes more when all do.
 */
export const COMPARE_MAX_CELLS = 9_000_000;
/**
 * THE MARKS OF CHANGED LINES are a comparison made again at every key, however small the file: 4,000 lines each. The editor's own comparison
 * (fancy-file-commons 0.5.1) skips what is equal at the start and the end, so one edit is quick at any size; two edits far apart, at the top
 * and at the bottom, still cost all the lines between them, and they set this limit. Measured with real keys (scripts/files-large-measure.mjs,
 * the `-rows` sizes) with those two edits, on Linux and on Windows: 0.08 s a key on both at 3,000 lines, 0.12 and 0.11 at 4,000, 0.17 and 0.19
 * at 5,000, 0.48 on both at 10,000; with one edit 0.03 to 0.06 s at all of them. The aim is 0.15 s (Tynn #1528). Compare has a limit of its
 * own, which is lower: it is another comparison, and it draws every line.
 */
export const MARKS_MAX_CELLS = 16_000_000;
/**
 * Above this many characters one key takes about 0.3 s even in plain text, and the line says so. Measured with real keys at the start of
 * the file, where they take longest (scripts/files-large-measure.mjs, fancy-code 0.18.7), on Linux and on Windows: 0.10 and 0.08 s at 500 KB,
 * 0.15 and 0.13 s at 1 MB, 0.23 and 0.20 s at 2 MB, 0.32 and 0.30 s at 3 MB, 0.78 s on both at 8 MB. At the end of the file it is a third to
 * a half of that. The time is the editor's own, so measure again when a new release of it is taken (Tynn #1528).
 */
export const SLOW_ABOVE_CHARS = 2_500_000;
/**
 * WITH WORD WRAP Enter is what is slow, because the lines are measured again: in the middle of the file, on Linux and on Windows, 0.22 and
 * 0.21 s at 300 KB, 0.32 and 0.35 s at 500 KB, 0.66 and 0.71 s at 1 MB, 1.3 and 1.4 s at 2 MB; another key takes 0.13 s at 1 MB. The size
 * counts, not the number of lines: 500 KB in 25,000 short lines take 0.35 s on both (Tynn #1528).
 */
export const SLOW_WRAPPED_ABOVE_CHARS = 400_000;
/** Above this many characters the editor holds the window long enough to notice, so "Opening…" is on the screen before it begins. */
export const OPENING_ABOVE_CHARS = 50_000;
/** What was left out comes back only below this part of its limit, so that typing at the limit does not switch it to and fro. */
export const BACK_BELOW = 0.8;

export interface LeftOut {
    readonly colours: boolean;
    readonly marks: boolean;
    readonly slow: boolean;
    /** Whether long lines were wrapped: what is slow then says nothing of the same file without it. */
    readonly wrapped: boolean;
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
export function leftOut(was: LeftOut | null, size: { readonly chars: number; readonly pieces: number; readonly cells: number; readonly wrapped: boolean }): LeftOut {
    return {
        colours: over(was?.colours ?? false, size.chars, COLOURS_MAX_CHARS) || over(was?.colours ?? false, size.pieces, COLOURS_MAX_PIECES),
        marks: over(was?.marks ?? false, size.cells, MARKS_MAX_CELLS),
        slow: over(was?.wrapped === size.wrapped && was.slow, size.chars, size.wrapped ? SLOW_WRAPPED_ABOVE_CHARS : SLOW_ABOVE_CHARS),
        wrapped: size.wrapped,
    };
}

/** The line beside the file: only what this file would have had, and nothing about why. `null` = nothing is missing. */
export function leftOutWords(out: LeftOut, file: { readonly hasColours: boolean; readonly hasMarks: boolean; readonly editable: boolean }): string | null {
    const missing = [...(out.colours && file.hasColours ? ['colours'] : []), ...(out.marks && file.hasMarks ? ['change marks'] : [])];
    const said = [...(missing.length > 0 ? [`Shown without ${missing.join(' and ')}.`] : []), ...(out.slow && file.editable ? ['Typing is slow in a file this large.'] : [])];
    return said.length > 0 ? said.join(' ') : null;
}
