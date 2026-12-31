import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { parseReleaseDecision, parseReleases, type ReleasesView } from '../src/core/tynn-pages.js';
import { TynnReleasesPanel } from '../src/renderer/components/TynnReleasesPanel.js';
import { momentDay, plainDay } from '../src/renderer/day.js';

/**
 * A day in words (Tynn #1640). A moment (shipped, signed, made) is the day it was for the person who reads it: its first ten
 * characters are the day in UTC, which in the evening in America is the next one. A day that somebody planned is that day for
 * everybody. The window makes the words, not the host: the host may be another computer, in another time zone.
 * The zone is set for each case (Node reads TZ again when it is assigned), with a control that it took.
 */
const ZONE = process.env.TZ;
afterEach(() => { if (ZONE === undefined) delete process.env.TZ; else process.env.TZ = ZONE; });
const here = (zone: string, hourOfNoonUtc: number): void => { process.env.TZ = zone; expect(new Date('2026-11-28T12:00:00Z').getHours()).toBe(hourOfNoonUtc); };
/** 23:30 on 28 November in New York, 13:30 on the 29th in Tokyo. */
const SHIPPED = '2026-11-29T04:30:00+00:00';
const words = (day: number, month = 10): string => new Date(2026, month, day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const view = (): ReleasesView => parseReleases({ releases: [{ id: 'v1', number: '1.0.0', title: 'First', released_at: SHIPPED, slice_count: 0, slices_accepted_count: 0, top_slices: [] }] })!;
const page = (v: ReleasesView): string => renderToStaticMarkup(<TynnReleasesPanel state={{ state: 'ready', view: v }} />);

describe('the day a release shipped', () => {
    it('is the day it was for the person who reads it: the evening before in New York', () => {
        here('America/New_York', 7);
        const html = page(view());
        expect([html.includes(words(28)), html.includes(words(29)), html.includes('2026-11-29')]).toEqual([true, false, false]);
    });
    it('and the day after in Tokyo', () => {
        here('Asia/Tokyo', 21);
        expect(page(view())).toContain(words(29));
    });
    it('from an older Genie, which sent its day alone, is that day', () => {
        here('America/New_York', 7);
        const v = view(), { releasedAt: _none, ...older } = v.releases[0]! as unknown as Record<string, unknown>;
        expect(older.date).toBe('2026-11-29');
        expect(page({ ...v, releases: [older] } as unknown as ReleasesView)).toContain(words(29));
    });
    it('and the day its decision was signed is read the same way', () => {
        here('America/New_York', 7);
        const decision = parseReleaseDecision({ schema: 'release_decision.v1', decision: { signed: true, valid: true, signed_at: SHIPPED, signed_by: { name: 'Release Signer' }, in: [], not_in: [], evidence: [] } });
        expect(decision?.signedAt).toBe(SHIPPED);
        const html = page({ ...view(), releases: [], waiting: [{ id: 'v3', number: '2.0.0', title: 'Next', kind: null, decision, decisionRefused: null }] });
        expect([html.includes(words(28)), html.includes('2026-11-29')]).toEqual([true, false]);
    });
});

describe('the two kinds of day', () => {
    it.each([['America/New_York', 7], ['Asia/Tokyo', 21], ['UTC', 12]] as const)('a planned day is the same day in %s', (zone, noon) => {
        here(zone, noon);
        for (const planned of ['2026-11-28', '2026-11-28T00:00:00+00:00', '2026-11-28T00:00:00.000000Z']) expect(plainDay(planned, { year: true })).toBe(words(28));
    });
    it('the year is said where it is asked for, or is another one than now', () => {
        here('America/New_York', 7);
        const short = new Date(2026, 10, 28).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        expect([momentDay(SHIPPED, { now: new Date(2026, 11, 1) }), momentDay(Date.parse(SHIPPED), { now: new Date(2027, 0, 1) }), plainDay('2026-11-28', { now: new Date(2026, 0, 1) })]).toEqual([short, words(28), short]);
    });
    it('what is no day is nothing', () => {
        expect([momentDay(null), momentDay(''), momentDay('soon'), plainDay(null), plainDay('soon'), plainDay('2026-13-40'), plainDay('2026-02-30')]).toEqual(['', '', '', '', '', '', '']);
    });
});

/** A new place that makes a day by hand makes this red: src/renderer/day.ts is where it is done. */
describe('no day is made by hand', () => {
    const src = join(process.cwd(), 'src');
    /** On purpose, each with its reason. */
    const KEPT: Readonly<Record<string, string>> = { 'core/tynn-pages.ts': 'the day in UTC that a window of an older Genie still draws' };
    const BY_HAND: ReadonlyArray<readonly [string, RegExp]> = [
        ['toLocaleDateString', /[.]toLocaleDateString[(]/], // One that makes only a clock's time is no day.
        ['Intl.DateTimeFormat', /Intl[.]DateTimeFormat[(](?!(?=[^)]*\bhour:)(?![^)]*\b(?:day|month|year|weekday|dateStyle):))/],
        ['a time cut off', /(?:_at|At|\bat|\biso|[dD]ate|_on|ISOString[(][)])[?!]?[.](?:slice|substring|substr)[(]0, ?1[06][)]/], ['a time cut at its T', /[.]split[(]'T'[)]/],
        ['a list of months', /['"]Jan(?:uary)?['"], ?['"]Feb/],
    ];
    const found = (source: string): string[] => BY_HAND.filter(([, sign]) => sign.test(source)).map(([name]) => name);
    const files = readdirSync(src, { recursive: true }).map((f) => String(f).split(sep).join('/')).filter((f) => /[.]tsx?$/.test(f) && (f.startsWith('renderer/') || /^core[/](?:tynn-|who-has-access[.])/.test(f)));

    it('CONTROL: each way is found, and nothing in what is right', () => {
        expect(['new Date(x).toLocaleDateString()', 'new Intl.DateTimeFormat(l)', "new Intl.DateTimeFormat(l, { day: 'numeric', hour: 'numeric' })", 'at.slice(0, 10)', 'd.signedAt.slice(0, 10)', 'r.released_at?.slice(0, 10)', 'iso.slice(0, 10)', 'd.toISOString().slice(0, 10)', "iso.split('T')[0]", "const MONTHS = ['Jan', 'Feb', 'Mar']", "['January', 'February']"].map((s) => found(s).length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
        expect(["new Intl.DateTimeFormat(l, { hour: 'numeric', hour12: false })", 'momentDay(r.releasedAt)', 'sha.slice(0, 10)', 'items.slice(0, 10)', 'new Date(x).toLocaleString()'].flatMap(found)).toEqual([]);
        expect(files.length).toBeGreaterThan(150);
        expect(files).toContain('core/who-has-access.ts');
    });
    it('in the windows and in what is read from Tynn', () => {
        const at = (f: string): string => relative(process.cwd(), join(src, f)).split(sep).join('/');
        expect(files.filter((f) => f !== 'renderer/day.ts' && !(f in KEPT)).flatMap((f) => found(readFileSync(join(src, f), 'utf8')).map((how) => `${at(f)}: ${how}`))).toEqual([]);
        for (const f of Object.keys(KEPT)) expect(found(readFileSync(join(src, f), 'utf8')), f).toEqual(['a time cut off']);
    });
});
