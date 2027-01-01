import { beforeEach, expect, it } from 'vitest';
import { GATHER_MS, OneNotice, SAME_END_MS } from '../src/main/one-notice.js';

/** Every window of Genie learns by itself that Do Not Disturb ended; the system says what needs the person once (Tynn #1768). */
let now: number, due: { at: number; run: () => void }[], notice: OneNotice;
beforeEach(() => { now = 1_000; due = []; notice = new OneNotice({ now: () => now, after: (ms, run) => { due.push({ at: now + ms, run }); } }); });
const later = (ms: number): void => { now += ms; for (const d of due.filter((x) => x.at <= now)) d.run(); due = due.filter((x) => x.at > now); };
const all = async (...asked: Promise<boolean>[]): Promise<boolean[]> => { later(GATHER_MS); return Promise.all(asked); };

it('two windows of one computer, both behind: one of them says it', async () => {
    expect(await all(notice.asks('', false, 5), notice.asks('', false, 5))).toEqual([true, false]);
});

it('it is the one that has shown that computer the longest, whichever asks first: it has heard of all that came', async () => {
    expect(await all(notice.asks('', false, 9), notice.asks('', false, 5), notice.asks('', false, 7))).toEqual([false, true, false]);
    later(SAME_END_MS);
    expect(await all(notice.asks('', false, 5), notice.asks('', false, 9))).toEqual([true, false]);
});

it('one of them in front, whichever asks first: none says it', async () => {
    expect(await all(notice.asks('', false, 5), notice.asks('', true, 9))).toEqual([false, false]);
    later(SAME_END_MS);
    expect(await all(notice.asks('', true, 9), notice.asks('', false, 5))).toEqual([false, false]);
});

it('one that hears of the same end after the others were answered: it is not said again', async () => {
    expect(await all(notice.asks('', false, 9))).toEqual([true]);
    later(1_000);
    expect(await all(notice.asks('', false, 5))).toEqual([false]);
});

it('another computer, and the next end, are said for themselves', async () => {
    expect(await all(notice.asks('', false, 5), notice.asks('wss://studio.example/genie', false, 9))).toEqual([true, true]);
    later(SAME_END_MS);
    expect(await all(notice.asks('', false, 5))).toEqual([true]);
});
