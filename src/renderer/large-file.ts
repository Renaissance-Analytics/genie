import { useEffect, useMemo, useState } from 'react';
import { getLanguage, registerLanguage, type Tokenizer } from '@particle-academy/fancy-code';
import { COLOURS_MAX_CHARS, COLOURS_MAX_PIECES, comparisonCells, OPENING_ABOVE_CHARS, leftOut, type LeftOut } from '../core/large-file.js';

/** The language name that has no colours. */
export const PLAIN = 'plaintext';

/** The pieces of the last text of each language: counted here and coloured by the editor, but read once. */
const readers = new Map<string, Tokenizer>();
function reader(own: Tokenizer): Tokenizer {
    let last: { readonly source: string; readonly pieces: ReturnType<Tokenizer> } | null = null;
    return (source) => {
        if (source.length > COLOURS_MAX_CHARS) return [];
        if (last?.source !== source) last = { source, pieces: own(source) };
        return last.pieces;
    };
}

/**
 * A language as Files uses it (Tynn #1488): the package's own, except that a text above a limit is not coloured. The editor learns
 * of another language only AFTER it has drawn the new text once, and colouring a large paste that one time is what must not happen.
 */
export function filesLanguage(language: string): string {
    const name = `files:${language}`;
    if (getLanguage(name)) return name;
    const own = getLanguage(language);
    if (!own) return PLAIN;
    const read = reader(own.tokenize);
    readers.set(name, read);
    registerLanguage({ name, tokenize: (source: string) => { const pieces = read(source); return pieces.length > COLOURS_MAX_PIECES ? [] : pieces; } });
    return name;
}

/** How many coloured pieces this text has; 0 above the size at which there are no colours anyway. */
const piecesIn = (language: string, text: string): number => readers.get(language)?.(text).length ?? 0;

/** What is left out for the open file, held while it stays open so that typing at a limit does not switch it to and fro. */
export function useLeftOut(path: string | null, text: string, baseline: string | undefined, language: string, wrapped: boolean): LeftOut {
    const [kept, setKept] = useState<{ readonly path: string | null; readonly out: LeftOut } | null>(null);
    const cells = useMemo(() => (baseline === undefined ? 0 : comparisonCells(baseline, text)), [baseline, text]);
    const pieces = useMemo(() => piecesIn(language, text), [language, text]);
    const was = kept !== null && kept.path === path ? kept.out : null;
    const out = leftOut(was, { chars: text.length, pieces, cells, wrapped });
    // Decided in the same drawing as the text itself: one drawing with the marks still on is one too many.
    if (was === null || was.colours !== out.colours || was.marks !== out.marks || was.slow !== out.slow || was.wrapped !== out.wrapped) setKept({ path, out });
    return out;
}

/** Runs `then` once what is drawn now is on the screen. A window that is not shown draws no frames, so it does not wait for one. */
function afterPaint(then: () => void): () => void {
    let frame = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => { cancelAnimationFrame(frame); clearTimeout(late); clearTimeout(timer); then(); };
    const late = setTimeout(go, 250);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { timer = setTimeout(go, 0); }); });
    return () => { cancelAnimationFrame(frame); clearTimeout(late); clearTimeout(timer); };
}

/**
 * Whether the file is still to be opened: the editor holds the window while it takes a large text, so the page first shows that it is
 * opening. Once it is there it stays, however large it grows while somebody types.
 */
export function useOpening(path: string | null, text: string): boolean {
    const [shown, setShown] = useState<string | null>(null);
    const opening = path !== null && path !== shown && text.length > OPENING_ABOVE_CHARS;
    if (!opening && path !== shown) setShown(path);
    useEffect(() => (opening ? afterPaint(() => setShown(path)) : undefined), [opening, path]);
    return opening;
}
