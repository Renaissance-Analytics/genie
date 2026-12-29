import { useMemo, useState } from 'react';
import { getLanguage, registerLanguage } from '@particle-academy/fancy-code';
import { COLOURS_MAX_CHARS, comparisonCells, leftOut, type LeftOut } from '../core/large-file.js';

/** The language name that has no colours. */
export const PLAIN = 'plaintext';

/**
 * A language as Files uses it (Tynn #1488): the package's own, except that a text above the limit is not coloured. The editor learns
 * of another language only AFTER it has drawn the new text once, and colouring a large paste that one time is what must not happen.
 */
export function filesLanguage(language: string): string {
    const name = `files:${language}`;
    if (getLanguage(name)) return name;
    const own = getLanguage(language);
    if (!own) return PLAIN;
    registerLanguage({ name, tokenize: (source: string) => (source.length > COLOURS_MAX_CHARS ? [] : own.tokenize(source)) });
    return name;
}

/** What is left out for the open file, held while it stays open so that typing at a limit does not switch it to and fro. */
export function useLeftOut(path: string | null, text: string, baseline: string | undefined): LeftOut {
    const [kept, setKept] = useState<{ readonly path: string | null; readonly out: LeftOut } | null>(null);
    const cells = useMemo(() => (baseline === undefined ? 0 : comparisonCells(baseline, text)), [baseline, text]);
    const was = kept !== null && kept.path === path ? kept.out : null;
    const out = leftOut(was, { chars: text.length, cells });
    // Decided in the same drawing as the text itself: one drawing with the marks still on is one too many.
    if (was === null || was.colours !== out.colours || was.marks !== out.marks || was.slow !== out.slow) setKept({ path, out });
    return out;
}
