import { describe, expect, it } from 'vitest';
import { dashboardGridTemplate, fitBoard } from '../src/core/dashboard-view.js';
import type { WaitingBadge } from '../src/core/waiting.js';

/** The agent's column in a narrow window (Tynn #1842): with every other column gone, the long name is what gives way. */
const approval: WaitingBadge = { kind: 'approval', count: 1, label: '1 approval' };
const DRAWN = ['agent', 'workspace', 'status', 'target', 'stop'] as const;
const board = (width: number) => fitBoard(DRAWN, { width, names: ['release-and-migrations'], status: [{ word: 'Waiting on you', badges: [approval] }] }).columns;
const agentTrack = (columns: ReturnType<typeof board>) => dashboardGridTemplate(columns).split(' ')[0];

describe('a long agent name in a narrow window', () => {
    it('with Status and Stop alone beside it, its column may be narrower than the name', () => {
        expect(board(392)).toEqual(['agent', 'status', 'stop']);
        expect(agentTrack(board(392))).toBe('minmax(0,max-content)');
    });
    it('beside the workspace the name is whole: that column goes first', () => {
        expect(board(700)).toContain('workspace');
        expect(agentTrack(board(700))).toBe('max-content');
    });
    it('what it does, what waits and its Stop never give way', () => {
        expect(dashboardGridTemplate(board(392))).toBe('minmax(0,max-content) minmax(max-content,1fr) max-content');
    });
});
