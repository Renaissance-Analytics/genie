import { describe, expect, it } from 'vitest';
import { billChange, estimateOf, estimateWords, exceeds, isStale, moneyWords, sourceWords, sumMoney, type StepPrice } from '../src/core/deploy-estimate.js';

/** DEPLOYMENT: WHAT A PLAN COSTS (Tynn #873). The amounts are made up; nothing here says what a provider asks. */
const NOW = Date.UTC(2026, 11, 30, 12), DAY = 86_400_000;
const daysAgo = (days: number): string => new Date(NOW - days * DAY).toISOString();
const usd = (amount: string) => ({ amount, currency: 'USD' });
const price = (monthly: string | null, over: Partial<Extract<StepPrice, { known: true }>> = {}): StepPrice => ({ known: true, monthly: monthly === null ? null : usd(monthly), once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/pricing', source: 'The provider\'s trial run', asOf: '2026-12-30', ...over });
const notKnown: StepPrice = { known: false, why: 'Its API gives no prices.', pricesUrl: 'https://cloud.example/pricing' };
const words = (...prices: StepPrice[]): string => estimateWords(estimateOf(prices, NOW));

describe('the line a person reads', () => {
    it('CONTROL: prices that are known are added, exactly', () => {
        expect(words(price('0.10'), price('0.20'), price('12'))).toBe('≈ $12.30 / month');
        expect(estimateOf([price('0.1'), price('0.2')], NOW).monthly).toEqual([usd('0.3')]);
        expect(estimateOf([price('5.00'), price('-12.50')], NOW).monthly).toEqual([usd('-7.50')]);
        expect(estimateOf([price('0.05'), price('-0.10')], NOW).monthly).toEqual([usd('-0.05')]);
    });

    it('what is paid once stands beside it', () => {
        expect(words(price('12', { once: usd('5') }))).toBe('≈ $12.00 / month (+ $5.00 once)');
        expect(words(price(null, { once: usd('5') }))).toBe('≈ $5.00 once');
    });

    it('a price that is not known is never $0, and the sum says that it is a part', () => {
        expect(words(notKnown)).toBe('Price not known');
        expect(words(price('12'), notKnown)).toBe('≈ $12.00 / month, and 1 price not known');
        expect(words(notKnown, price('12'), notKnown)).toBe('≈ $12.00 / month, and 2 prices not known');
        expect(estimateOf([price('12'), notKnown, notKnown], NOW)).toMatchObject({ notKnown: 2, pricesUrls: ['https://cloud.example/pricing'] });
    });

    it.each([['an amount that is no number', price('about 5')], ['an amount with a comma', price('1,000')], ['no currency', price('5', { monthly: { amount: '5', currency: '' } })], ['no amount at all', price(null)]])('%s is not known either', (_what, odd) => {
        expect(words(odd)).toBe('Price not known');
        expect(billChange([odd], NOW).notKnown).toBe(true);
        // Whoever reads that finds the provider's prices beside it.
        expect(estimateOf([odd, price('5')], NOW)).toMatchObject({ notKnown: 1, pricesUrls: ['https://cloud.example/pricing'] });
    });

    it('what costs by use is said, and adds nothing to the number', () => {
        expect(words(price('12'), price(null, { usage: true }))).toBe('≈ $12.00 / month + usage');
        expect(words(price(null, { usage: true }))).toBe('+ usage');
        expect(estimateOf([price('12'), price(null, { usage: true })], NOW).monthly).toEqual([usd('12')]);
    });

    it('two currencies are not added to each other', () => {
        expect(words(price('12'), price('3', { monthly: { amount: '3', currency: 'EUR' } }), price('1'))).toBe('≈ $13.00 + €3.00 / month');
    });

    it('less than a cent is not shown as nothing; nothing is', () => {
        expect([moneyWords(usd('0.0004')), moneyWords(usd('-0.0004')), moneyWords(usd('0.00')), moneyWords(usd('-3'))]).toEqual(['$0.01', '-$0.01', '$0.00', '-$3.00']);
    });

    it('a plan without steps has no price', () => {
        expect(words()).toBe('No price');
    });
});

describe('where a price is from', () => {
    it('every source is named with its date, each once', () => {
        const { sources } = estimateOf([price('1'), price('2'), price('3', { source: 'The price list', asOf: '2026-12-01T08:00:00Z' }), notKnown], NOW);
        expect(sources.map(sourceWords)).toEqual(['The provider\'s trial run, 2026-12-30', 'The price list, 2026-12-01']);
    });

    it.each([[59, false], [60, false], [61, true], [-1, false], [-2, true], [-400, true]])('a price of %i days ago: stale is %s', (days, stale) => {
        expect(isStale(daysAgo(days), NOW)).toBe(stale);
        expect(sourceWords(estimateOf([price('1', { asOf: daysAgo(days) })], NOW).sources[0]!).includes('prices may be stale')).toBe(stale);
    });

    it('a date nobody can read is said, and is not taken for a new one', () => {
        expect(estimateOf([price('1', { source: 'A list', asOf: 'spring' })], NOW).sources.map(sourceWords)).toEqual(['A list, date not known: prices may be stale']);
    });
});

describe('what a plan does to the bill', () => {
    const nothing = { notKnown: false, monthly: [], once: [] };
    it('CONTROL: only an exact 0 is no change', () => {
        expect(billChange([price('0'), price('0.00')], NOW)).toEqual(nothing);
        expect(billChange([], NOW)).toEqual(nothing);
    });
    it.each([['more', price('5')], ['less', price('-5')], ['part of a cent', price('0.0001')], ['something once', price('0', { once: usd('5') })]])('%s changes it', (_what, one) => {
        expect(exceeds(billChange([price('0'), one], NOW), usd('0'))).toBe(true);
        expect(billChange([price('0'), one], NOW).notKnown).toBe(false);
    });
    it.each([['a price that is not known', notKnown], ['a rounded 0', price('0', { how: 'rounded' })], ['a 0 that was worked out', price('0', { how: 'estimate' })], ['what costs by use', price('0', { usage: true })]])('%s is not known', (_what, one) => {
        expect(billChange([price('0'), one], NOW).notKnown).toBe(true);
    });
    it.each<[string, string, string]>([['an exact 0 of 61 days ago', '0', daysAgo(61)], ['an exact 0 of a date still to come', '0', daysAgo(-2)], ['a small amount of a date nobody can read', '0.10', 'spring']])('%s is not known: nobody can say what it is now', (_what, amount, asOf) => {
        expect(billChange([price(amount, { asOf })], NOW).notKnown).toBe(true);
        // Its provider's prices are a press away, and what it was still counts for the amount that asks.
        expect(estimateOf([price(amount, { asOf })], NOW).pricesUrls).toEqual(['https://cloud.example/pricing']);
        expect(exceeds(billChange([price('21', { asOf })], NOW), usd('20'))).toBe(true);
    });
    it('CONTROL: one of 60 days ago is known, and needs no link', () => {
        expect(billChange([price('0', { asOf: daysAgo(60) })], NOW)).toEqual(nothing);
        expect(estimateOf([price('5')], NOW).pricesUrls).toEqual([]);
    });
    it('more and less that make 0 together are a change all the same', () => {
        expect(billChange([price('5'), price('-5')], NOW).monthly).toEqual([usd('10')]);
    });
    it('one that is not known is not covered by another that changes', () => {
        expect(billChange([price('5'), notKnown], NOW)).toEqual({ notKnown: true, monthly: [usd('5')], once: [] });
    });
    it('a sum of what was billed: what is given back is taken off, nothing is said as 0, and each currency is its own', () => {
        expect(sumMoney([usd('5.10'), usd('-2'), { amount: '1', currency: 'EUR' }])).toEqual([usd('3.10'), { amount: '1', currency: 'EUR' }]);
        expect([sumMoney([usd('0')]), sumMoney([])]).toEqual([[usd('0')], []]);
    });
    it('more than an amount: a month or once, to the last cent, and never compared across currencies', () => {
        const over = (most: string, ...prices: StepPrice[]) => exceeds(billChange(prices, NOW), usd(most));
        expect([over('20', price('20')), over('20', price('12'), price('8.00'))]).toEqual([false, false]);
        expect([over('20', price('20.0001')), over('20', price('12'), price('9')), over('20', price('0', { once: usd('21') }))]).toEqual([true, true, true]);
        expect(over('20', price('1', { monthly: { amount: '1', currency: 'EUR' } }))).toBe(true);
    });
});
