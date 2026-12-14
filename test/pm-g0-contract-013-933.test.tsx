import { describe, expect, it } from 'vitest';
import { releaseLookOf } from '../src/core/release-kind.js';
import { sliceStateOf } from '../src/core/slice-state.js';

/** A row as Tynn sends it: any keys (a legacy `status` included), only `state` read. */
const tynnRow = (row: Record<string, unknown>): Record<string, unknown> => row;

/**
 * PM G-0 (Tynn #933), CARRIED TO THE PM CUTOVER (workspace-ux 0.15.0, PM GC-1 Tynn #1099). A Slice's `state` is the
 * persisted SliceState and the only state Tynn sends: the legacy `status` and the map from it are gone (the owner: the
 * PM refactor REPLACES the old). A release's kind is roadmap or hotfix, with Tynn's colour token. The board's own
 * rendering of both is test/tynn-board-panel.test.tsx.
 */
describe("a Slice's state is Tynn's `state`, never inferred", () => {
    it('a known state is itself', () => {
        expect(sliceStateOf({ state: 'ready' })).toBe('ready');
        expect(sliceStateOf({ state: 'rejected' })).toBe('rejected');
    });

    it('a state Genie does not know is unknown', () => {
        expect(sliceStateOf({ state: 'nonsense' })).toBe('unknown');
        expect(sliceStateOf({ state: null })).toBe('unknown');
        expect(sliceStateOf({ state: 7 })).toBe('unknown');
    });

    it('a legacy status is not read: a row without a state is unknown, whatever its status says', () => {
        expect(sliceStateOf(tynnRow({ status: 'qa' }))).toBe('unknown');
        expect(sliceStateOf(tynnRow({ state: 'ready', status: 'done' }))).toBe('ready');
    });
});

describe("a release's kind and colour", () => {
    it('reads the kind and the colour token; anything else is not a kind or a token', () => {
        expect(releaseLookOf({ release_kind: 'hotfix', colour: 'orange' })).toEqual({ kind: 'hotfix', colour: 'orange' });
        expect(releaseLookOf({ release_kind: 'roadmap', colour: 'teal' })).toEqual({ kind: 'roadmap', colour: 'teal' });
        // Tynn's token only: a free value never reaches a class name.
        expect(releaseLookOf({ release_kind: 'hotfix', colour: '#ff0000' })).toEqual({ kind: 'hotfix', colour: null });
        expect(releaseLookOf({ release_kind: 'normal', colour: 'teal' })).toBeNull();
        expect(releaseLookOf({ id: 'v', status: 'active' })).toBeNull();
    });
});
