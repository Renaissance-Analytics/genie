import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonMail, type PersonMailPort } from '../src/main/feature-mail.js';
import { fakeMailpit, INBOXES } from './inbox-genie-mail-1135.fixtures.js';

/**
 * A MAILPIT RETRY IS QUIET (Tynn #1142, after #2286). Each notice from PersonMail becomes a `local-features` push, and every
 * window then takes a new snapshot. #2286 told the window after EVERY retry, a failed one included, and retried even where
 * no Mailpit is configured at all: up to 30 pushes about nothing (the gate's local-door row, check 10, saw one).
 *  - a read tells the window only when what section() reports has changed;
 *  - no reader = no Mailpit configured (its registry entry has no API port): nothing is polled. Creating one is a change of
 *    the engines, which takes a new snapshot, and the snapshot's section() then reads it.
 *
 * Fixtures name no person.
 */
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const HOUR = 60 * 60 * 1000;
function mailpit(start: 'none' | 'down' | 'up') {
    const f = fakeMailpit();
    let state = start;
    let reads = 0;
    const reader = { ...f.reader, page: async (q: { start: number; limit: number }) => { reads += 1; if (state !== 'up') throw new Error('connect ECONNREFUSED'); return f.reader.page(q); } };
    const port: PersonMailPort = { reader: () => (state === 'none' ? null : reader), inboxes: () => INBOXES, workspaceName: () => null, events: () => null };
    return { port, set: (s: typeof state) => { state = s; }, reads: () => reads };
}

describe('a retry tells the window only what changed', () => {
    it('configured but down: every failed read, the first and each retry, notifies nobody', async () => {
        const m = mailpit('down');
        let told = 0;
        const mail = new PersonMail(m.port, () => { told += 1; });
        const stop = mail.watch();
        mail.section();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(m.reads()).toBe(5); // now, then after 1, 2, 4 and 8 s
        expect(told).toBe(0);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(told).toBe(0);
        stop();
        mail.close();
    });

    it('the retry that first succeeds notifies exactly once', async () => {
        const m = mailpit('down');
        let told = 0;
        const mail = new PersonMail(m.port, () => { told += 1; });
        mail.watch();
        await vi.advanceTimersByTimeAsync(1500);
        m.set('up');
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(mail.section()).toMatchObject({ available: true, unread: 2 });
        expect(told).toBe(1);
        mail.close();
    });

    it('CONTROL: up from the start, the first read notifies once', async () => {
        const m = mailpit('up');
        let told = 0;
        const mail = new PersonMail(m.port, () => { told += 1; });
        mail.section();
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(told).toBe(1);
        expect(m.reads()).toBe(1);
        mail.close();
    });
});

describe('no Mailpit configured', () => {
    it('sets no timer and notifies nobody, however often the window asks', async () => {
        const m = mailpit('none');
        let told = 0;
        const mail = new PersonMail(m.port, () => { told += 1; });
        const stop = mail.watch();
        mail.section();
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(mail.section()).toMatchObject({ available: false, unread: null });
        expect(told).toBe(0);
        stop();
        mail.close();
    });

    it('configured later: the next snapshot reads it, retries while it comes up, and notifies once', async () => {
        const m = mailpit('none');
        let told = 0;
        const mail = new PersonMail(m.port, () => { told += 1; });
        mail.watch();
        await vi.advanceTimersByTimeAsync(HOUR);
        m.set('down');
        mail.section(); // the engines' change takes a snapshot
        await vi.advanceTimersByTimeAsync(1500);
        m.set('up');
        await vi.advanceTimersByTimeAsync(10_000);
        expect(mail.section()).toMatchObject({ available: true, unread: 2 });
        expect(told).toBe(1);
        mail.close();
    });

    it('a change only the drawer saw is still told by the next read', async () => {
        const f = fakeMailpit();
        let told = 0;
        const mail = new PersonMail({ ...f.port, events: () => null }, () => { told += 1; });
        await mail.list();
        expect(told).toBe(0);
        const stop = mail.watch();
        await vi.advanceTimersByTimeAsync(0);
        expect(told).toBe(1);
        stop();
        mail.close();
    });
});
