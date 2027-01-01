import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { expect, it } from 'vitest';
import { TYNN_API_VERSION } from '../src/core/tynn-api-version.js';

/**
 * EVERY STAND-IN TYNN OF A CHECK SERVES THE DATE GENIE SPEAKS (Tynn #1815). One that served the date before was "older than this Genie":
 * nothing was read from it, and its row waited for a page that could not come. Here that is red with the file's name, before a row runs.
 */
it('a stand-in Tynn that names a date by itself names the one Genie speaks', () => {
    const files = readdirSync('scripts', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.mjs'));
    const named = files.flatMap((f) => [...readFileSync(join('scripts', f), 'utf8').matchAll(/(?:\bcurrent: |\b(?:API_DATE|SPOKEN) = )'(\d{4}-\d\d-\d\d)'/g)].map((m) => ({ file: f.replaceAll(sep, '/'), date: m[1] })));
    expect(named.length).toBeGreaterThan(10);
    expect(named.filter((n) => n.date !== TYNN_API_VERSION)).toEqual([]);
});
