import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonMail, PERSON_MAIL_RETRY, type PersonMailPort } from '../src/main/feature-mail.js';
import type { MailEventsSource } from '../src/main/mailpit-events.js';
import type { MailpitSummary } from '../src/main/mailpit-reader.js';
import { fakeMailpit, INBOXES, summary, who } from './inbox-genie-mail-1135.fixtures.js';

/**
 * THE INBOX COUNT WHEN MAILPIT WAS DOWN AT THE FIRST READ (Tynn #1142, issue #829). PersonMail read Mailpit's unread count
 * once, on the snapshot's first ask, and a read that failed (a Mailpit not up yet) counted as that
 * first read. So a Genie that started before its Mailpit showed no count until the person opened the drawer, and the
 * websocket that would have fired had never opened (MailpitEvents does not open a socket again that never opened). Now a
 * failed read is not the first read: it is tried again, with a bounded backoff, until one succeeds; then the window is told,
 * and a watch whose socket never opened subscribes again.
 *
 * Fixtures name no person.
 */

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Mailpit is configured but not up (its reads are refused) until `up()`; every read is counted. */
function lateMailpit() {
    const f = fakeMailpit();
    let up = false;
    let asked = 0;
    const listeners = new Set<(m: MailpitSummary) => void>();
    const events: MailEventsSource = {
        subscribe: (listener) => {
            listeners.add(listener);
            return { ready: up ? Promise.resolve() : Promise.reject(new Error("Mailpit's websocket did not open")), close: () => { listeners.delete(listener); } };
        },
    };
    const port: PersonMailPort = { reader: () => ({ ...f.reader, page: async (q) => { asked += 1; if (!up) throw new Error('connect ECONNREFUSED'); return f.reader.page(q); } }), inboxes: () => INBOXES, workspaceName: () => null, events: () => events };
    return { port, up: () => { up = true; }, asked: () => asked, listeners, arrive: (m: MailpitSummary) => { f.pool.unshift(m); for (const l of [...listeners]) l(m); } };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('Mailpit down at the first read', () => {
    it('the read is tried again until Mailpit answers; then the count shows and the window is told', async () => {
        const m = lateMailpit();
        let changes = 0;
        const mail = new PersonMail(m.port, () => { changes += 1; });
        expect(mail.section()).toMatchObject({ available: false, unread: null });
        await flush();
        expect(mail.section()).toMatchObject({ available: false, unread: null });
        await vi.advanceTimersByTimeAsync(1000);
        expect(m.asked()).toBe(2);
        m.up();
        const before = changes;
        await vi.advanceTimersByTimeAsync(2000);
        expect(mail.section()).toMatchObject({ available: true, unread: 2 });
        expect(changes).toBeGreaterThan(before);
        mail.close();
    });

    it('the backoff grows and is bounded: no read more often than its cap, and none after its last try', async () => {
        const m = lateMailpit();
        const mail = new PersonMail(m.port, () => {});
        mail.section();
        await flush();
        await vi.advanceTimersByTimeAsync(10_000);
        // 1 s, 2 s, 4 s: three retries in the first ten seconds, not ten.
        expect(m.asked()).toBe(4);
        await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
        const tried = m.asked();
        expect(tried).toBe(1 + (PERSON_MAIL_RETRY?.attempts ?? -1));
        await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
        expect(m.asked()).toBe(tried);
        mail.close();
    });

    it('once a read has succeeded nothing is retried, and close() stops a pending retry', async () => {
        const ok = fakeMailpit();
        let reads = 0;
        const mail = new PersonMail({ ...ok.port, reader: () => ({ ...ok.reader, page: async (q) => { reads += 1; return ok.reader.page(q); } }) }, () => {});
        mail.section();
        await flush();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(reads).toBe(1);

        const m = lateMailpit();
        const down = new PersonMail(m.port, () => {});
        down.section();
        await flush();
        down.close();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(m.asked()).toBe(1);
    });

    it('a watch whose websocket never opened subscribes again once Mailpit answers, so new mail moves the count', async () => {
        const m = lateMailpit();
        let changes = 0;
        const mail = new PersonMail(m.port, () => { changes += 1; });
        const stop = mail.watch();
        await flush();
        m.up();
        await vi.advanceTimersByTimeAsync(1000);
        expect(mail.section()).toMatchObject({ available: true, unread: 2 });
        expect(m.listeners.size).toBe(1);
        const before = changes;
        m.arrive(summary('m5', { To: [who('app@orbit.mail.gen')], Created: '2026-12-18T10:05:00Z' }));
        await flush();
        expect(mail.section().unread).toBe(3);
        expect(changes).toBeGreaterThan(before);
        stop();
        expect(m.listeners.size).toBe(0);
        mail.close();
    });
});
