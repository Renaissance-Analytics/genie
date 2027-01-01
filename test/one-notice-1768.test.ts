import { beforeEach, expect, it } from 'vitest';
import { GATHER_MS, OneNotice, SAME_END_MS } from '../src/main/one-notice.js';

/** Every window of Genie learns by itself that Do Not Disturb ended; the system says what needs the person once (Tynn #1768). */
let now: number, due: { at: number; run: () => void }[], notice: OneNotice;
beforeEach(() => { now = 1_000; due = []; notice = new OneNotice({ now: () => now, after: (ms, run) => { due.push({ at: now + ms, run }); } }); });
const later = (ms: number): void => { now += ms; for (const d of due.filter((x) => x.at <= now)) d.run(); due = due.filter((x) => x.at > now); };
const all = async (...asked: Promise<boolean>[]): Promise<boolean[]> => { later(GATHER_MS); return Promise.all(asked); };

it('two windows of one computer, both behind: one of them says it', async () => {
    expect(await all(notice.asks('', false), notice.asks('', false))).toEqual([true, false]);
});

it('one of them in front, whichever asks first: none says it', async () => {
    expect(await all(notice.asks('', false), notice.asks('', true))).toEqual([false, false]);
    later(SAME_END_MS);
    expect(await all(notice.asks('', true), notice.asks('', false))).toEqual([false, false]);
});

it('one that had to wait for its computer asks after the other: it is not said again', async () => {
    expect(await all(notice.asks('', false))).toEqual([true]);
    later(3_000);
    expect(await all(notice.asks('', false))).toEqual([false]);
});

it('another computer, and the next end, are said for themselves', async () => {
    expect(await all(notice.asks('', false), notice.asks('wss://studio.example/genie', false))).toEqual([true, true]);
    later(SAME_END_MS);
    expect(await all(notice.asks('', false))).toEqual([true]);
});
