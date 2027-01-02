/**
 * WHAT SOMEBODY ELSE WROTE, IN A SENTENCE OF GENIE'S (Tynn #875). An agent gives names, a folder, a region, and they stand on the card that the
 * person approves. None of them may read as if Genie had said it: each is one short plain line when it is taken in, and stands in “ ” wherever
 * it is said. No such text can hold “ or ” itself, so where one ends is always known. A card draws them apart from its own words.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** In “ ”, and what could end it early, turn the line round or not be seen is shown for what it is. */
export function quote(text: string): string {
    return `“${seen(text.replace(/[“”]/g, '"'))}”`;
}
/** What cannot be seen, or turns the line round, is shown for what it is. `lines`: a text of several lines keeps them. */
export function seen(text: string, lines = false): string {
    return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (lines && c === '\n' ? c : `[U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`));
}
/** A name as the person types it: as it stands on the card, with what no keyboard has shown for what it is, and single blanks. */
export const typedAs = (name: string): string => seen(name.replace(/[“”]/g, '"')).replace(/\s+/g, ' ').trim();
export const quoted = (texts: readonly string[]): string => texts.map(quote).join(', ');

/** A sentence in its parts: `given` is what stood in “ ”. */
export function toldParts(text: string): readonly { readonly text: string; readonly given: boolean }[] {
    return text.split(/“([^“”]*)”/).map((part, i) => ({ text: part, given: i % 2 === 1 })).filter((part) => part.text !== '');
}

/** Why it is not taken, said as a sentence; null: it is. `what`: "The name". */
export function lineProblem(what: string, text: string, most = 100): string | null {
    if (text.length > most) return `${what} has more than ${most} characters.`;
    if (UNSEEN.test(text)) return `${what} has a line break or a character that cannot be seen.`;
    if (/[“”]/.test(text)) return `${what} cannot have “ or ” in it.`;
    return text.trim() === '' || text !== text.trim() || /\s{2}/.test(text) ? `${what} is empty, or has blanks at an end or several in a row.` : null;
}
/** A plain path inside the repository. */
export function folderProblem(folder: string): string | null {
    const parts = folder.split('/');
    return lineProblem('The folder', folder, 200) ?? (/[\\:]/.test(folder) || parts.some((part) => part === '' || part === '.' || part === '..') ? 'The folder is a path inside the repository, like apps/web, without . or .. in it.' : null);
}
/** As git takes a branch's name (git check-ref-format). */
export function branchProblem(branch: string): string | null {
    return lineProblem('The branch', branch, 200) ?? (/[\s~^:?*[\\]|[.]{2}|@[{]|^[-/.]|[/.]$|[/]{2}|[/][.]|[.]lock(?:[/]|$)/.test(branch) ? 'This cannot be the name of a branch.' : null);
}
export const variableProblem = (name: string): string | null => (/^[A-Za-z_][A-Za-z0-9_.:-]{0,199}$/.test(name) ? null : 'The name of a variable is letters, digits and _ and begins with no digit.');
