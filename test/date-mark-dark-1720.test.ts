import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The calendar and the clock in a date or time field are drawn by the browser, black on every page unless it is told that the page is dark. */
describe('a date or time field', () => {
    const css = readFileSync('src/renderer/tokens.css', 'utf8');
    const rule = /([^{}*/]+)\{ color-scheme: dark; \}/.exec(css)?.[1]?.trim() ?? '';
    it('has the browser draw its calendar and clock for the dark theme there, whatever kind it is', () => {
        for (const kind of ['date', 'time', 'datetime-local', 'month', 'week']) expect(rule, kind).toContain(`[type="${kind}"]`);
        expect(rule).toMatch(/^:is\(\.dark, \[data-theme="dark"\]\) input:is\(/);
    });
    it('and it is said once, for the dark theme alone', () => {
        expect(css.match(/color-scheme:/g)).toHaveLength(1);
    });
});
