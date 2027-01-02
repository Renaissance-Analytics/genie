import { describe, expect, it } from 'vitest';
import { scrollBarMovesNothing } from '../scripts/lived-in/spots.mjs';

/** THE CHECK OF THE AGENT'S ROW ITSELF (Tynn #1664): a scroll bar may move no button, while the agent's turn goes on beside it. */
const AT = ['agent-more 678-702', 'stream 58-123', 'changes 125-197', 'move-now 450-674', 'toggle-plan-column 682-706'], STOP = 'stop-turn 650-674';
const looks = (...all: string[][]) => { let n = 0; return async () => all[Math.min(n++, all.length - 1)]!; };
const byBar = (hidden: string[], scroll: string[]) => async (bar: 'hidden' | 'scroll') => (bar === 'scroll' ? scroll : hidden);

describe('a scroll bar moves no button', () => {
    it('all stand where they stood', async () => { expect((await scrollBarMovesNothing(looks(AT))).ok).toBe(true); });
    it('a turn that ends between the two looks takes its Stop away: that is no move, and it is looked at again', async () => {
        expect((await scrollBarMovesNothing(looks([STOP, ...AT], AT))).ok).toBe(true);
    });
    it.each<[string, string[]]>([
        ['moves one', AT.map((a) => a.replace('450-674', '440-664'))],
        ['takes one away', AT.slice(1)],
        ['brings one', [STOP, ...AT]],
    ])('a bar that %s is found, however often it is looked at', async (_what, scroll) => { expect((await scrollBarMovesNothing(byBar(AT, scroll))).ok).toBe(false); });
    it('a turn that ends while the bar moves a button hides nothing', async () => {
        expect((await scrollBarMovesNothing(looks([STOP, ...AT], AT.map((a) => a.replace('678-702', '663-687'))))).ok).toBe(false);
    });
    it('no controls is no answer', async () => { expect((await scrollBarMovesNothing(looks([]))).ok).toBe(false); });
});
