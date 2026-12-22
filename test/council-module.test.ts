import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/* The council core is a module of its own (Tynn #863): another implementation ports it, so it leans on nothing in Genie. */

const DIR = resolve(__dirname, '../src/core/council');
const files = readdirSync(DIR, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).sort();
const importsOf = (file: string) => [...readFileSync(join(DIR, file), 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);

/** The imports of `file` that leave the module; node:crypto is the one thing it may use. */
const outside = (file: string, specs: readonly string[]) => specs.filter((s) =>
    s.startsWith('.') ? relative(DIR, resolve(DIR, file, '..', s)).startsWith('..') : s !== 'node:crypto');

describe('src/core/council', () => {
    it('imports nothing outside itself but node:crypto', () => {
        expect(files).toEqual(['canonical.ts', 'digest.ts', 'index.ts', 'presets.ts', 'sign.ts', 'tally.ts', 'types.ts', 'validate.ts']);
        expect(files.flatMap(importsOf).length).toBeGreaterThan(20);
        for (const f of files) expect(outside(f, importsOf(f)), f).toEqual([]);
        expect(outside('index.ts', ['../jcs.js', 'node:fs', 'ajv', './types.js'])).toEqual(['../jcs.js', 'node:fs', 'ajv']);
    });

    it('keeps node:crypto to digest.ts and sign.ts, so a window can check a charter without it', () => {
        const direct = files.filter((f) => importsOf(f).includes('node:crypto'));
        expect(direct).toEqual(['digest.ts', 'sign.ts']);
        for (const f of ['validate.ts', 'presets.ts', 'canonical.ts', 'types.ts']) {
            expect(importsOf(f).filter((s) => /\/(?:digest|sign|tally|index)\.js$/.test(s)), f).toEqual([]);
        }
    });
});
