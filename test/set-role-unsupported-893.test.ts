import { describe, expect, it } from 'vitest';
import { REMOTE_METHODS, parseMessage } from '../src/core/remote-protocol.js';

/**
 * A MACHINE'S ROLE IS NO LONGER CHANGED FROM GENIE (Tynn #893; coordinator ruling 2026-12-16). `tynnNetwork.setRole` is
 * not a bridge method: a client of any version that still calls it is answered `unsupported` (the call settles, nothing
 * hangs, Tynn #894), never a role change.
 */
describe('tynnNetwork.setRole', () => {
    it('is not a bridge method', () => {
        expect(REMOTE_METHODS as readonly string[]).not.toContain('tynnNetwork.setRole');
    });

    it('a call to it is answered unsupported, with its id', () => {
        const r = parseMessage(JSON.stringify({ kind: 'call', id: 7, method: 'tynnNetwork.setRole', args: ['ws_1', 'pilot', '123456'] }));
        expect(r).toMatchObject({ ok: false, id: 7, code: 'unsupported' });
    });

    it('a method that stays is still a method (control)', () => {
        expect(REMOTE_METHODS as readonly string[]).toContain('tynnNetwork.classifyLink');
        expect(parseMessage(JSON.stringify({ kind: 'call', id: 8, method: 'tynnNetwork.classifyLink', args: ['x'] })).ok).toBe(true);
    });
});
