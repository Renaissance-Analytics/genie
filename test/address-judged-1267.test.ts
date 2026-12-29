import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * EVERY PLACE THAT REPLACES THE WINDOW'S ADDRESS LOOKS AT WHERE THE WINDOW IS NOW (Tynn #1267). `replaceAddress` (window-address.ts)
 * hands its judge that address; a replace written by hand is how a page a person had just asked for was lost (#1023, #1261, #1267).
 * A new one is refused here: use `replaceAddress`, or, when the person's own press is what replaces it, name it below with that reason.
 */
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const REPLACES = /\blocation\s*(?:\?\.|\.)\s*(?:replace|assign)\s*\(|\bhistory\s*(?:\?\.|\.)\s*replaceState\s*\(|\blocation\s*\.\s*href\s*=(?![=>])|\b(?:window|document|globalThis|self)\s*\.\s*location\s*=(?![=>])/;
/** A judge that takes no address, or says it does not use it. */
const UNJUDGED = /\breplaceAddress\(\s*(?:async\s*)?(?:\(\s*(?:\)|_)|_\w*\s*=>)/;

const PRESSES: readonly { readonly file: string; readonly has: string; readonly why: string }[] = [
    { file: 'main/main.ts', has: "route.includes('?run=')", why: 'the person opened a run of the flow this window shows' },
    { file: 'renderer/App.tsx', has: "window.history.replaceState(null, '', window.location.pathname)", why: 'the phone takes its spent PIN out of the address, before it draws a page' },
    { file: 'renderer/App.tsx', has: "onSelectWorkspace={(workspaceId) => { window.history.replaceState(", why: 'the person picked a workspace on the phone' },
];
/** The address stays as it is: the workspace's id is put beside it (Tynn #1371). */
const BESIDE = { file: 'renderer/window-address.ts', has: "window.history.replaceState({ ...(typeof beside === 'object' ? beside : null), genieAt: place }, '');" };
const ITSELF = { file: 'renderer/window-address.ts', has: 'window.location.replace(`#${next}`);' };

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(?:ts|tsx)$/.test(f)).map((f) => f.split(sep).join('/'));
/** Comments out: a rule told in words is not a replace. */
const code = (line: string) => (/^\s*(?:\/\/|\/?\*)/.test(line) ? '' : line.replace(/(^|\s)\/\/ .*$/, '$1'));
const linesWith = (what: RegExp) => files.flatMap((file) => readFileSync(join(SRC, file), 'utf8').split(/\r?\n/).filter((line) => what.test(code(line))).map((line) => ({ file, line: line.trim() })));

describe('what replaces the window’s address', () => {
    it('goes through replaceAddress, or is a press named here', () => {
        const allowed = [ITSELF, BESIDE, ...PRESSES];
        expect(linesWith(REPLACES).filter(({ file, line }) => !allowed.some((a) => a.file === file && line.includes(a.has)))).toEqual([]);
    });

    it('each one named here is there, once', () => {
        const found = linesWith(REPLACES);
        for (const a of [ITSELF, BESIDE, ...PRESSES]) expect(found.filter(({ file, line }) => file === a.file && line.includes(a.has)), a.has).toHaveLength(1);
    });

    it('its judge reads the address it is given', () => {
        expect(linesWith(/\breplaceAddress\(/).length).toBeGreaterThan(3);
        expect(linesWith(UNJUDGED)).toEqual([]);
    });

    it('CONTROL: it knows one when it sees one', () => {
        for (const bad of ['window.location.replace(`#${x}`)', 'location.assign(x)', "history.replaceState(null, '', x)", 'window.location.href = x', 'window.location = x', 'location?.replace(x)']) expect(REPLACES.test(bad), bad).toBe(true);
        for (const fine of ['window.location.hash = x', 'if (location.href === x)', 'const location = 1', 'name.replace(a, b)', 'location.hash.slice(1)']) expect(REPLACES.test(fine), fine).toBe(false);
        for (const bad of ['replaceAddress(() => x)', 'replaceAddress((_at) => x)', 'replaceAddress(_ => x)']) expect(UNJUDGED.test(bad), bad).toBe(true);
        expect(UNJUDGED.test('replaceAddress((at) => at)')).toBe(false);
    });
});
