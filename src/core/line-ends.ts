/**
 * THE LINE ENDS OF A FILE STAY ITS OWN (Tynn #1614). The text field of a page knows one kind, so what comes back from it after a
 * key has that one in every line: here only what was typed is put into the text of before. Pure.
 */

const CR = '\r';

/** The text as a page's text field has it. */
export const lineEndsShown = (text: string): string => (text.includes(CR) ? text.replace(/\r\n?/g, '\n') : text);

/** Where `n` letters of the shown text end in the text itself, counted on from a place that is known. */
function placeOf(text: string, n: number): number {
    let at = 0;
    for (let left = n; left > 0; left -= 1) at += text[at] === CR && text[at + 1] === '\n' ? 2 : 1;
    return at;
}

/** The line end a new line gets at this place: that of the line it is made from, else of the one before it. */
function lineEndAt(text: string, at: number): string {
    const last = at === 0 ? -1 : Math.max(text.lastIndexOf('\n', at - 1), text.lastIndexOf(CR, at - 1));
    const before = last === -1 ? undefined : text[last] === '\n' && text[last - 1] === CR ? '\r\n' : text[last];
    const after = /\r\n?|\n/.exec(text.slice(at))?.[0];
    return (last === at - 1 ? before ?? after : after ?? before) ?? '\n';
}

/** `typed`, one edit after `was`, with the line ends of `was` in all that was not typed. */
export function withLineEndsOf(was: string, typed: string): string {
    if (!was.includes(CR) || typed.includes(CR)) return typed;
    const shown = lineEndsShown(was), most = Math.min(shown.length, typed.length);
    let start = 0, end = 0;
    while (start < most && shown[start] === typed[start]) start += 1;
    while (end < most - start && shown[shown.length - 1 - end] === typed[typed.length - 1 - end]) end += 1;
    const from = placeOf(was, start);
    return was.slice(0, from) + typed.slice(start, typed.length - end).replaceAll('\n', lineEndAt(was, from)) + was.slice(placeOf(was, shown.length - end));
}
