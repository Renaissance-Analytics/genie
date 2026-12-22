/**
 * THE CANONICAL JSON (Tynn #863, spec #499 §3.2): the one byte form of a council record, which is what is hashed and signed.
 *
 * Object keys are sorted by their UTF-8 bytes (not by UTF-16 code unit, which differs outside the BMP), lists keep their
 * order, there is no whitespace, and nothing is escaped that JSON.stringify does not escape. What two languages would not
 * write the same way is REFUSED: a float, an integer past ±(2^53−1), a lone surrogate. It agrees with change-council's
 * canonical form (vectors/). It is not RFC 8785 (core/jcs.ts), which sorts by UTF-16 and writes floats.
 */

export type CanonicalFault = 'float' | 'unsafe_integer' | 'lone_surrogate' | 'too_deep' | 'not_json';

export class CanonicalError extends Error {
    readonly code: CanonicalFault;
    constructor(code: CanonicalFault, message: string) {
        super(message);
        this.name = 'CanonicalError';
        this.code = code;
    }
}

/** Objects and lists inside one another, the outermost included. */
export const MAX_DEPTH = 64;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.prototype.toString.call(value) === '[object Object]';
}

function text(value: string): string {
    if (/\p{Surrogate}/u.test(value)) throw new CanonicalError('lone_surrogate', 'a string holds half of a surrogate pair, which has no UTF-8 form');
    return JSON.stringify(value);
}

/** Orders UTF-16 code units as the UTF-8 bytes of their characters: a surrogate pair is above the rest of the BMP. */
const rank = (unit: number): number => (unit >= 0xe000 ? unit - 0x800 : unit >= 0xd800 ? unit + 0x2000 : unit);

function byUtf8(a: string, b: string): number {
    const shorter = Math.min(a.length, b.length);
    for (let i = 0; i < shorter; i += 1) {
        const x = a.charCodeAt(i), y = b.charCodeAt(i);
        if (x !== y) return rank(x) - rank(y);
    }
    return a.length - b.length;
}

export function canonicalize(value: unknown): string {
    return write(value, 0);
}

function write(value: unknown, depth: number): string {
    if (value === null || typeof value === 'boolean') return String(value);
    if (typeof value === 'string') return text(value);
    if (typeof value === 'number') {
        if (!Number.isInteger(value) || Object.is(value, -0)) throw new CanonicalError('float', 'a number is not a whole number; write it as a string');
        if (!Number.isSafeInteger(value)) throw new CanonicalError('unsafe_integer', 'a number is outside ±(2^53−1); write it as a string');
        return String(value);
    }
    const list = Array.isArray(value);
    if (!list && !isPlainObject(value)) throw new CanonicalError('not_json', `JSON has no ${typeof value === 'object' ? 'such object' : typeof value}`);
    if (depth >= MAX_DEPTH) throw new CanonicalError('too_deep', `more than ${MAX_DEPTH} levels of nesting`);
    // Array.from, so a hole is an undefined and is refused.
    if (list) return `[${Array.from(value as unknown[], (item) => write(item, depth + 1)).join(',')}]`;
    const keys = Object.keys(value).sort(byUtf8);
    return `{${keys.map((k) => `${text(k)}:${write(value[k], depth + 1)}`).join(',')}}`;
}

/** Every string, or number, in a JSON text. */
const TOKENS = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d[-+.\deE]*/g;

/**
 * A record's JSON text, parsed. `JSON.parse` alone reads `1.0`, `1e2` and `-0` as whole numbers, where another language
 * reads floats and refuses them; here they are refused too, so both read the same record or neither does.
 */
export function parseCouncilJson(json: string): unknown {
    let value: unknown;
    try {
        value = JSON.parse(json);
    } catch (error) {
        throw new CanonicalError('not_json', error instanceof Error ? error.message : 'not JSON');
    }
    for (const [token] of json.matchAll(TOKENS)) {
        if (token.startsWith('"')) continue;
        if (!/^-?\d+$/.test(token) || token === '-0') throw new CanonicalError('float', `${token} is not written as a whole number`);
        if (!Number.isSafeInteger(Number(token))) throw new CanonicalError('unsafe_integer', `${token} is outside ±(2^53−1)`);
    }
    return value;
}
