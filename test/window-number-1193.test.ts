import { describe, expect, it } from 'vitest';
import { windowNumber } from '../src/main/window-number.js';

describe('which window it is, as Windows knows it', () => {
    it('is its handle, as a number', () => {
        const eight = Buffer.alloc(8), four = Buffer.alloc(4);
        eight.writeBigUInt64LE(66324n); four.writeUInt32LE(66324);
        expect([windowNumber(eight), windowNumber(four)]).toEqual(['66324', '66324']);
        expect([windowNumber(Buffer.alloc(8)), windowNumber(Buffer.alloc(0)), windowNumber(Buffer.alloc(3, 1))]).toEqual([null, null, null]);
    });
});
