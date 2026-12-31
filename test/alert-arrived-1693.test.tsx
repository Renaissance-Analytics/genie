// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { SECURITY_OVERDUE_MS, SecurityNoticeBook, securityAlertOf, type SecurityAlert } from '../src/core/security-notices.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { agoDay } from '../src/renderer/day.js';
import { DeckOnDashboard } from './helpers/deck-on-dashboard.js';

/**
 * WHEN AN ALERT THAT IS STILL OPEN ARRIVED (Tynn #1693). Its day counts only time its workspace was awake, so it can be four days
 * old when the person is asked. The notice says when it arrived, as a day of the person who reads it, and stays right while it is
 * open. The host sends the time; the window makes the words. Fixture names only.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR;
const ZONE = process.env.TZ;
let root: Root | null = null, box: HTMLElement;
beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    box = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
    act(() => root?.unmount()); root = null; box.remove(); vi.useRealTimers();
    if (ZONE === undefined) delete process.env.TZ; else process.env.TZ = ZONE;
});
/** Node reads TZ again when it is assigned; noon in UTC says that it took. */
const here = (zone: string, noon: number): void => { process.env.TZ = zone; expect(new Date('2026-11-28T12:00:00Z').getHours()).toBe(noon); };
const draw = (view: React.ReactNode): void => { act(() => { root ??= createRoot(box); root.render(view); }); };
const text = (): string => (box.textContent ?? '').replace(/\s+/g, ' ');

const alertOf = (n: number, at: number, over: Partial<SecurityAlert> = {}): SecurityAlert => ({
    ...securityAlertOf({ kind: 'dependabot', key: `acme/app:dependabot:${n}`, number: n, title: `Unsafe parser ${n}`, url: `https://github.com/acme/app/security/dependabot/${n}`, repo: 'acme/app', severity: 'high' } as never, at),
    hands: [{ id: 'a1', name: 'atlas', stage: 'has', at }], ...over,
});
/** What a host whose clock says `now` sends of these alerts, as the wire carries it. */
function sent(alerts: readonly SecurityAlert[], now: number): DeckItem[] {
    const book = new SecurityNoticeBook({ load: () => ({ alerts, dismissed: [] }), save: () => {}, now: () => now });
    return JSON.parse(JSON.stringify(book.items())) as DeckItem[];
}
const desktop = (items: DeckItem[]) => <DeckOnDashboard items={items} signals={{ flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false }} answering={null} onAnswer={() => {}} onOpenItem={() => {}} />;
const phone = (items: DeckItem[]) => <MobileShell host="test" locked={false} refusal={null} items={items} answering={null} onAnswer={() => {}} onDisconnect={() => {}} />;
const WINDOWS = [['the window', desktop], ['the phone page', phone]] as const;

describe('a day as it is said from today', () => {
    it('counts the days of the calendar, not of 24 hours', () => {
        here('America/New_York', 7);
        const now = new Date('2026-11-28T14:00:00Z'); // 9:00 on the 28th.
        const said = (iso: string): string => agoDay(iso, { now });
        expect([said('2026-11-28T05:00:00Z'), said('2026-11-28T04:59:00Z'), said('2026-11-27T05:00:00Z'), said('2026-11-27T04:59:00Z'), said('2026-11-24T15:00:00Z')]).toEqual(['today', 'yesterday', 'yesterday', '2 days ago', '4 days ago']);
    });
    it('is the day of the person who reads it, and never one early', () => {
        const at = Date.parse('2026-11-28T04:30:00Z'), now = new Date('2026-11-28T14:00:00Z');
        here('America/New_York', 7); expect(agoDay(at, { now })).toBe('yesterday');
        here('Asia/Tokyo', 21); expect(agoDay(at, { now })).toBe('today');
    });
    it('a day of 23 or 25 hours is one day', () => {
        here('America/New_York', 7);
        expect(agoDay('2026-11-01T04:30:00Z', { now: new Date('2026-11-02T05:30:00Z') })).toBe('yesterday'); // 25 hours long.
        expect(agoDay('2026-03-08T05:30:00Z', { now: new Date('2026-03-09T04:30:00Z') })).toBe('yesterday'); // 23 hours long.
    });
    it('a clock a little ahead of this one is today; what is no time is nothing', () => {
        const now = new Date(2026, 10, 28, 23, 59);
        expect([agoDay(now.getTime() + 5 * 60_000, { now }), agoDay(null, { now }), agoDay('', { now }), agoDay('soon', { now })]).toEqual(['today', '', '', '']);
    });
});

describe.each(WINDOWS)('%s says when an alert that is still open arrived', (_name, view) => {
    const at = new Date(2026, 10, 24, 15, 0).getTime();

    it('the days since it came, also when most of them were slept through', () => {
        const now = at + 4 * DAY;
        vi.setSystemTime(now);
        draw(view(sent([alertOf(1, at, { since: now - SECURITY_OVERDUE_MS })], now)));
        expect(text()).toContain('Still open on GitHub. It arrived 4 days ago.');
        expect(text()).not.toContain('a day after');
    });
    it('and stays right while it stays open, with nothing new from the host', () => {
        const now = at + DAY;
        vi.setSystemTime(now);
        draw(view(sent([alertOf(1, at)], now)));
        expect(text()).toContain('It arrived yesterday.');
        act(() => { vi.advanceTimersByTime(9 * HOUR - 60_000); });
        expect(text()).toContain('It arrived yesterday.');
        act(() => { vi.advanceTimersByTime(3 * 60_000); });
        expect(text()).toContain('Still open on GitHub. It arrived 2 days ago.');
        expect(text()).not.toContain('yesterday');
    });
    it('one that was away before it was ever here arrived when it came', () => {
        const now = at + 6 * DAY;
        vi.setSystemTime(now);
        // It came while its workspace slept, which woke for the first time five days on.
        draw(view(sent([alertOf(1, at, { since: at + 5 * DAY })], now)));
        expect(text()).toContain('It arrived 6 days ago.');
    });
    it('several in one notice each say their own, and only those asked about for that', () => {
        const now = at + 3 * DAY;
        vi.setSystemTime(now);
        const secret: SecurityAlert = { ...alertOf(3, at), key: 'acme/app:secret-scanning:3', kind: 'secret-scanning' };
        draw(view(sent([alertOf(1, at), alertOf(2, at + 2 * DAY), secret], now)));
        expect(text().match(/Still open on GitHub[.] It arrived [^.]+[.]/g)).toEqual(['Still open on GitHub. It arrived 3 days ago.', 'Still open on GitHub. It arrived yesterday.']);
        expect(text()).toContain('A secret was leaked. Revoke it where it was issued.');
        expect(text().match(/It arrived/g)).toHaveLength(2);
    });
    it('from an older Genie, which sends no time, its words stand as they are', () => {
        const now = at + DAY;
        vi.setSystemTime(now);
        const { arrivedAt: _none, ...item } = sent([alertOf(1, at)], now)[0]!;
        draw(view([{ ...item, why: 'Words of an older Genie.' }]));
        expect(text()).toContain('Words of an older Genie.');
        expect(text()).not.toContain('It arrived');
    });
});

it('a window of an older Genie, which does not know the time, says only what is so', () => {
    const at = new Date(2026, 10, 24, 15, 0).getTime(), items = sent([alertOf(1, at)], at + 4 * DAY);
    expect(items[0]!.why?.split('\n')[0]).toBe('Still open on GitHub.');
    expect(items[0]!.arrivedAt).toBe(at);
});
