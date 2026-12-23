import { describe, expect, it } from 'vitest';
import { AccountStaysNotices, type FailedMove } from '../src/core/account-stays.js';
import { alertsBetween } from '../src/core/alert-diff.js';
import { needsYouCount, noticeClass } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { isNoticeToast } from '../src/core/genie-notices.js';

/** ONE CARD FOR A SWITCH THAT DID NOT TAKE (Tynn #1248): however many agents went back, one card says how many, where they stay and why. */
const move = (over: Partial<FailedMove> = {}): FailedMove => ({ provider: 'claude', to: { id: 'acc_main', label: 'Main' }, from: ['Second'], said: ['This account may not be used here'], count: 3, at: 5_000, ...over });

describe('the card for agents that stay because the account did not start them', () => {
    it('says how many, where they stay, what did not start and why; it only tells, and names no agent as broken', () => {
        const items = new AccountStaysNotices(() => [move()]).items();
        expect(items).toHaveLength(1);
        expect(items[0]!.title).toBe('3 agents stay on Second. They could not start on Main: This account may not be used here');
        expect([noticeClass(items[0]!), needsYouCount(items), isNoticeToast(items[0]!, new Set()), items[0]!.provider]).toEqual(['info', 0, true, 'claude']);
        // Not heard either.
        expect(alertsBetween({ deckItems: [], agents: [] }, { deckItems: items, agents: [] })).toEqual([]);
        expect(new AccountStaysNotices(() => [move({ count: 1 })]).items()[0]!.title).toBe('1 agent stays on Second. It could not start on Main: This account may not be used here');
        expect(new AccountStaysNotices(() => [move({ from: ['Second', 'Third'] })]).items()[0]!.title).toMatch(/^3 agents stay on Second and Third\. /);
        expect(new AccountStaysNotices(() => []).items()).toEqual([]);
    });

    it('more agents go back: the same card grows; every reason is in its detail', () => {
        let now = [move({ count: 1 })];
        const cards = new AccountStaysNotices(() => now);
        const first = cards.items()[0]!;
        now = [move({ count: 2, said: ['This account may not be used here', 'Not logged in'] })];
        const then = cards.items();
        expect(then.map((i) => i.id)).toEqual([first.id]);
        expect(then[0]!.title).toMatch(/^2 agents stay on Second/);
        expect(then[0]!.detail).toContain('Not logged in');
    });

    it('dismissed, it stays away while more go back; the next switch has a card of its own', () => {
        let now = [move({ count: 1 })], told = 0;
        const cards = new AccountStaysNotices(() => now);
        cards.onChange(() => { told += 1; });
        const item = cards.items()[0]!;
        expect(resolveDeckAnswer(item, 'dismiss', '')).toEqual({ kind: 'dismiss-account-stays', id: item.id });
        expect(cards.dismiss(item.id)).toBe(true);
        expect([cards.items(), told, cards.dismiss(item.id)]).toEqual([[], 1, false]);
        now = [move({ count: 2 })];
        cards.changed();
        expect([cards.items(), told]).toEqual([[], 2]);
        now = [move({ count: 1, at: 9_000 })];
        expect(cards.items()).toHaveLength(1);
    });
});
