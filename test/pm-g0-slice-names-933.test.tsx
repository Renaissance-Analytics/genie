import { describe, expect, it } from 'vitest';
import { sharedProtocol } from '../src/core/genie-protocol.js';
import { SLICE_STATE_LABEL, sliceStateOf } from '../src/core/slice-state.js';

/** A row as Tynn sends it: any keys (a legacy `status` included), only `state` read. */
const tynnRow = (row: Record<string, unknown>): Record<string, unknown> => row;

/**
 * PM G-0 (Tynn #933; spec .ai/plans/specs/pm-model.md §7, §11, §16), carried to the PM cutover (workspace-ux 0.15.0,
 * PM GC-1 Tynn #1099). Genie tells its agents the Slice verbs; a Slice's state is Tynn's `state` and nothing else (the
 * legacy status and its migration map are gone). The board's columns, cards and verbs are test/tynn-board*.test.ts(x).
 */
describe('the agents are told the Slice verbs', () => {
    const md = sharedProtocol([], 'tynn');

    it('names every new verb', () => {
        for (const verb of ['propose', 'ready', 'run', 'submit', 'accept', 'reject', 'decide', 'record']) expect(md).toContain(`\`${verb}\``);
    });

    it('calls a story a Slice and a VIP a hotfix', () => {
        expect(md).toMatch(/Slice is one PR/);
        expect(md).toMatch(/hotfix/i);
        expect(md).not.toMatch(/\bVIP\b/);
    });

    it('no longer teaches start / test / finish', () => {
        expect(md).not.toMatch(/start when you pick it up, test when the PR is green, finish when/);
    });

    it('CONTROL: with no Tynn, no Slice verbs', () => {
        expect(sharedProtocol([], 'files')).not.toContain('`submit`');
    });
});

describe('a Slice\'s state', () => {
    it('is the row\'s state', () => {
        expect(sliceStateOf({ state: 'ready' })).toBe('ready');
        expect(sliceStateOf({ state: 'failed' })).toBe('failed');
        expect(sliceStateOf({ state: 'cancelled' })).toBe('cancelled');
    });

    it('is never mapped from a legacy status: a row that names none of the nine is unknown', () => {
        for (const status of ['backlog', 'in_progress', 'qa', 'done', 'blocked', 'archived']) expect(sliceStateOf(tynnRow({ status }))).toBe('unknown');
        expect(sliceStateOf(tynnRow({ state: 'nonsense', status: 'qa' }))).toBe('unknown');
    });

    it('has a label for all nine states', () => {
        expect(SLICE_STATE_LABEL).toEqual({
            proposed: 'Proposed', ready: 'Ready', running: 'Running', awaiting_review: 'Awaiting review', accepted: 'Accepted',
            blocked: 'Blocked', rejected: 'Rejected', cancelled: 'Cancelled', failed: 'Failed',
        });
    });
});
