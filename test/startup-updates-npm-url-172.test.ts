import { describe, expect, it } from 'vitest';
import { npmLatestUrl } from '../src/main/startup-updates-host.js';
import { HOST_TOOLS } from '../src/core/toolchain.js';

/**
 * CODEQL #172 (js/incomplete-sanitization): the startup update check built the registry URL with
 * `pkg.replace('/', '%2F')`, which encodes only the FIRST slash. A name is now checked against npm's own name rule
 * (lower case, an optional `@scope/`, URL-safe characters, at most 214) and anything else gets no URL at all, so no
 * request is built from it; a valid scoped name keeps its '@' and has its one slash encoded.
 */
describe('npmLatestUrl', () => {
    it('a plain name is the registry path as it is', () => {
        expect(npmLatestUrl('typescript')).toBe('https://registry.npmjs.org/typescript/latest');
    });

    it('a scoped name keeps its @ and has its slash encoded', () => {
        expect(npmLatestUrl('@anthropic-ai/claude-code')).toBe('https://registry.npmjs.org/@anthropic-ai%2Fclaude-code/latest');
    });

    it('every provider CLI Genie checks at start gets a URL (none is refused by the name rule)', () => {
        const names = HOST_TOOLS.flatMap((t) => (t.npmPackage ? [t.npmPackage] : []));
        expect(names.length).toBeGreaterThan(0);
        for (const name of names) expect(npmLatestUrl(name), name).toMatch(/^https:\/\/registry\.npmjs\.org\/[^/?#]+\/latest$/);
    });

    it('a name with two slashes gets no URL (the second slash used to stay raw and change the path)', () => {
        expect(npmLatestUrl('@scope/name/../../-/whoami')).toBeNull();
        expect(npmLatestUrl('@a/b/c')).toBeNull();
    });

    it('a name with ? or # gets no URL (they used to end the path and start a query or fragment)', () => {
        expect(npmLatestUrl('evil?x=1')).toBeNull();
        expect(npmLatestUrl('@scope/name#frag')).toBeNull();
    });

    it('other names the registry cannot hold get no URL', () => {
        for (const bad of ['', 'Upper', ' space', '.dot', '_under', '@/x', '@scope/', 'a%2Fb', 'x'.repeat(215), 'https://evil.example/x']) {
            expect(npmLatestUrl(bad), JSON.stringify(bad)).toBeNull();
        }
    });
});
