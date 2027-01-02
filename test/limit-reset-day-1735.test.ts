import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountSwitchNote } from '../src/core/account-switch.js';
import { timeOrDate } from '../src/core/clock-words.js';
import { pausedWords } from '../src/core/flow-pills.js';
import { headroomLine, type Headroom } from '../src/core/headroom.js';
import { limitAlertWords } from '../src/core/limit-alerts.js';
import { ledgerRow } from '../src/core/stream-view.js';
import { here, zoneBack } from './helpers/time-zone.js';

/**
 * A LIMIT THAT RESETS ON ANOTHER DAY SAYS THE DAY (Tynn #1735). "0% of 7d window left · resets 2:26 PM" was five days away, and read
 * as today. The time alone means today, in the reader's own zone; on any other day it is the date and the time.
 */
afterEach(() => { vi.useRealTimers(); zoneBack(); });

const at = (iso: string) => Date.parse(iso);
/** As the window draws it: a time is never broken over two lines. */
const nb = (s: string) => s.replace(/ /g, String.fromCharCode(160));
const room = (resetsAtMs: number, window = '7d'): Headroom => ({ plan: null, window, leftPct: 0, resetsAtMs, over: false, windows: [{ window, usedPct: 100, leftPct: 0, resetsAtMs, over: false }] });

describe('one rule for when', () => {
    it.each([
        ['Asia/Tokyo', 21, '11:30 PM', 'Fri, Jan 1, 12:30 AM'],
        ['America/Los_Angeles', 4, '6:30 AM', '7:30 AM'],
    ] as const)('in %s it is the reader’s own midnight that makes another day, across New Year too', (zone, noon, before, after) => {
        here(zone, noon);
        const now = at('2026-12-31T14:00:00Z');
        expect(timeOrDate(at('2026-12-31T14:30:00Z'), now)).toBe(nb(before));
        expect(timeOrDate(at('2026-12-31T15:30:00Z'), now)).toBe(nb(after));
    });
    it('the same day of another month or year is another day', () => {
        here('Asia/Tokyo', 21);
        const now = at('2026-12-31T03:00:00Z');
        expect(timeOrDate(at('2027-12-31T03:00:00Z'), now)).toBe(nb('Fri, Dec 31, 12:00 PM'));
        expect(timeOrDate(at('2027-01-31T03:00:00Z'), now)).toBe(nb('Sun, Jan 31, 12:00 PM'));
    });
});

describe('every place that says when a limit resets', () => {
    const now = () => { here('America/Los_Angeles', 4); return at('2026-12-31T18:00:00Z'); };
    const later = at('2027-01-05T22:26:00Z'), soon = at('2026-12-31T22:26:00Z');
    const DAY = 'Tue, Jan 5, 2:26 PM';

    it('the limit line: five days away with its date, today with the time alone', () => {
        const t = now();
        expect(headroomLine(room(later), null, t)).toBe(`0% of 7d window left · resets ${nb(DAY)}`);
        expect(headroomLine(room(later), 'the harbour team', t)).toBe(`0% of 7d window left on the harbour team · resets ${nb(DAY)}`);
        expect(headroomLine(room(soon, '5h'), null, t)).toBe(`0% of 5h window left · resets ${nb('2:26 PM')}`);
    });
    it('its row in the stream, which is never cut: the date stands at its end', () => {
        vi.useFakeTimers({ toFake: ['Date'], now: now() });
        const row = ledgerRow({ id: 'n', at: Date.now(), event: { kind: 'notice', level: 'warning', message: 'x', headroom: room(later) } } as never);
        expect([row.main, row.clamp]).toEqual([`0% of 7d window left · resets ${nb(DAY)}`, false]);
        const other = ledgerRow({ id: 'm', at: Date.now(), event: { kind: 'notice', level: 'warning', message: 'x' } } as never);
        expect(other.clamp, 'CONTROL: any other notice is one line, as before').toBe(true);
    });
    it('what running agents are told after a switch, by the nearest window', () => {
        const t = now(), both = (first: number): Headroom => ({ ...room(later), windows: [room(first, '5h').windows[0]!, room(later + 1).windows[0]!] });
        expect(accountSwitchNote('Lab', both(later), t)).toContain(`, resets ${DAY}. `);
        expect(accountSwitchNote('Lab', both(soon), t)).toContain(', resets Thu, Dec 31, 2:26 PM. ');
    });
    it('an alert that fired', () => {
        const fired = { alert: { thresholdPct: 90 }, usedPct: 95, window: '7d', resetsAtMs: later } as never; now();
        expect(limitAlertWords(fired).body).toBe(`Passed your 90% alert. Resets ${DAY}.`);
    });
    it('a flow that waits for its limit', () => {
        const t = now();
        expect(pausedWords(later, t)).toBe(`Paused · limit, resumes ${nb(DAY)}`);
        expect(pausedWords(soon, t)).toBe(`Paused · limit, resumes ${nb('2:26 PM')}`);
    });
});

/** A new place is read by somebody before it may say a time alone. */
describe('no other place words a reset with the time alone', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = `${dir}/${name}`; return statSync(join(dir, name)).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : []; });
    const code = (file: string) => readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));

    it('these use the time alone, none of them for a limit', () => {
        expect(walk('src').filter((file) => /\bclockAmPm\b/.test(code(file).join('\n'))).sort()).toEqual([
            'src/core/account-move.ts', // at most three hours away
            'src/core/clock-words.ts',
            'src/core/flow-schedule.ts', // beside the full date
            'src/renderer/components/HangNoticeBar.tsx', // when it happened
            'src/renderer/components/RendererNoticeBar.tsx', // when it happened
            'src/renderer/components/SafeModeBanner.tsx', // when it happened
        ]);
    });
    it('and nobody makes such a time by hand beside the words of a limit', () => {
        const found = walk('src').flatMap((file) => {
            const lines = code(file);
            return lines.flatMap((line, i) => (/toLocaleTimeString|DateTimeFormat/.test(line) && /reset|resum|limit/i.test(lines.slice(Math.max(0, i - 1), i + 2).join('\n')) ? [`${file}: ${line.trim()}`] : []));
        });
        expect(found).toEqual([]);
    });
});
