import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CanonicalError, canonicalize, parseCouncilJson } from '../src/core/council/index.js';

/*
 * THE COUNCIL'S CANONICAL JSON (Tynn #863): the bytes that are hashed and signed. Held to two sets of vectors: ours
 * (vectors/canonical.json) and change-council's own, unchanged, which its PHP and Node suites run too.
 */

interface Vector { name: string; input: string; canonical?: string; error?: string }
const vectors = (file: string) => (JSON.parse(readFileSync(join(__dirname, '../src/core/council/vectors', file), 'utf8')) as { vectors: Vector[] }).vectors;

function faultOf(run: () => unknown): string {
    try {
        run();
    } catch (error) {
        expect(error).toBeInstanceOf(CanonicalError);
        return (error as CanonicalError).code;
    }
    return 'accepted';
}

describe.each([['ours', 'canonical.json', 21], ['change-council\'s', 'change-council-canonical.json', 18]])('%s vectors', (_name, file, count) => {
    it('are all here', () => expect(vectors(file)).toHaveLength(count));

    it.each(vectors(file).map((v) => [v.name, v] as const))('%s', (_n, v) => {
        if (v.error !== undefined) expect(faultOf(() => canonicalize(parseCouncilJson(v.input)))).toBe(v.error);
        else expect(Buffer.from(canonicalize(parseCouncilJson(v.input)), 'utf8').equals(Buffer.from(v.canonical!, 'utf8'))).toBe(true);
    });
});

describe('a value already parsed', () => {
    it('is written as its text would be, for change-council\'s vectors under plain JSON.parse too', () => {
        for (const v of vectors('change-council-canonical.json')) {
            if (v.error !== undefined) expect(faultOf(() => canonicalize(JSON.parse(v.input))), v.name).toBe(v.error);
            else expect(canonicalize(JSON.parse(v.input)), v.name).toBe(v.canonical);
        }
    });

    it.each([
        ['a fraction', 0.1, 'float'], ['NaN', Number.NaN, 'float'], ['Infinity', Number.POSITIVE_INFINITY, 'float'], ['minus zero', -0, 'float'],
        ['undefined in an object', { a: undefined }, 'not_json'], ['a hole in a list', [1, , 2], 'not_json'], // eslint-disable-line no-sparse-arrays
        ['a function', () => 1, 'not_json'], ['a bigint', 1n, 'not_json'], ['a Date', new Date(0), 'not_json'], ['a Map', new Map(), 'not_json'],
    ])('refuses %s rather than writing something else', (_name, value, code) => {
        expect(faultOf(() => canonicalize(value))).toBe(code);
    });

    it('keeps a __proto__ key as the ordinary key it is', () => {
        expect(canonicalize(parseCouncilJson('{"b":1,"__proto__":{"a":2}}'))).toBe('{"__proto__":{"a":2},"b":1}');
    });
});
