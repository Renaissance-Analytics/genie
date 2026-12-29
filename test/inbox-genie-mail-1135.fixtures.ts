import type { Inbox } from '../src/core/mail.js';
import type { MailEventsSource } from '../src/main/mailpit-events.js';
import type { MailpitMessage, MailpitReader, MailpitSummary } from '../src/main/mailpit-reader.js';
import type { PersonMailPort } from '../src/main/feature-mail.js';

/** Shared fixtures for Tynn #1135's tests (inbox-genie-mail-1135.test.tsx, inbox-genie-mail-1135-host.test.ts). No real names. */
export const who = (address: string, name = '') => ({ Address: address, Name: name });
export const inboxOf = (id: string, workspaceId: string, name: string, slug: string): Inbox => ({ id, workspaceId, name, address: `${name}@${slug}.mail.gen`, smtpUser: `${name}@${slug}.mail.gen`, createdAt: 0 });
export const INBOXES: Inbox[] = [inboxOf('in-orbit-app', 'ws-orbit', 'app', 'orbit'), inboxOf('in-orbit-signup', 'ws-orbit', 'signup', 'orbit'), inboxOf('in-cedar-app', 'ws-cedar', 'app', 'cedar')];
export const NAMES: Record<string, string> = { 'ws-orbit': 'orbit-api', 'ws-cedar': 'cedar-shop' };

export function summary(id: string, over: Partial<MailpitSummary> = {}): MailpitSummary {
    return {
        ID: id, MessageID: `${id}@example.test`, Read: false, From: who('app@orbit.mail.gen', 'Orbit'), To: [], Cc: [], Bcc: [], ReplyTo: [],
        Subject: `subject ${id}`, Created: '2026-12-18T10:00:00Z', Size: 100, Attachments: 0, Snippet: `snippet ${id}`, Tags: [], ...over,
    };
}

// Newest first, as Mailpit lists them.
export const SUMMARIES: MailpitSummary[] = [
    summary('m4', { To: [who('signup@orbit.mail.gen')], Subject: 'Confirm your address', Created: '2026-12-18T10:04:00Z' }),
    summary('m3', { From: who('app@cedar.mail.gen', 'Cedar'), To: [who('buyer@example.test')], Username: 'app@cedar.mail.gen', Subject: 'Your receipt', Read: true, Created: '2026-12-18T10:03:00Z' }),
    summary('m2', { To: [who('app@orbit.mail.gen')], Subject: 'Welcome aboard', Attachments: 1, Created: '2026-12-18T10:02:00Z' }),
    summary('m1', { From: who('noreply@example.test'), To: [who('stranger@example.test')], Subject: 'Caught anyway', Read: true, Created: '2026-12-18T10:01:00Z' }),
];

export function fullMessage(id: string, over: Partial<MailpitMessage> = {}): MailpitMessage {
    const s = SUMMARIES.find((m) => m.ID === id) ?? summary(id);
    return {
        ID: s.ID, MessageID: s.MessageID, From: s.From, To: s.To, Cc: s.Cc, Bcc: s.Bcc, ReplyTo: s.ReplyTo, ReturnPath: 'bounce@orbit.mail.gen',
        Subject: s.Subject, Date: s.Created, Tags: s.Tags, Size: s.Size,
        Text: `Hello,\nyour code is 4821.\n<script>alert(1)</script>`, HTML: '<p>Hello, <b>your code</b> is 4821.</p><script>alert(1)</script>', Inline: [],
        Attachments: [{ PartID: '2', FileName: 'invoice.pdf', ContentType: 'application/pdf', ContentID: '', Size: 2048 }], ...over,
    };
}

export function fakeMailpit(options: { unread?: number | undefined; messages?: MailpitSummary[] } = {}) {
    const pool = [...(options.messages ?? SUMMARIES)];
    const asked: string[] = [];
    const overrides = new Map<string, Partial<MailpitMessage>>();
    const reader: MailpitReader = {
        source: { id: 'shared', sendApiClosed: true },
        page: async ({ start, limit }) => {
            asked.push(`page:${start}:${limit}`);
            const unread = 'unread' in options ? options.unread : pool.filter((m) => !m.Read).length;
            return { messages: pool.slice(start, start + limit), total: pool.length, ...(unread === undefined ? {} : { unread }) };
        },
        // Mailpit marks a message read when it is fetched whole.
        message: async (id) => {
            asked.push(`message:${id}`);
            const at = pool.findIndex((m) => m.ID === id);
            if (at < 0) throw new Error(`Genie's Mailpit answered 404 for /api/v1/message/${id}`);
            pool[at] = { ...pool[at]!, Read: true };
            return fullMessage(id, overrides.get(id));
        },
        headers: async () => ({}),
        // As Mailpit 1.30 has it (test/mailpit-measure/mail-empty-1431.accept.ts): an empty list is every mail, and one it does not hold spoils the rest.
        remove: async (ids) => {
            asked.push(`remove:${ids.join(',')}`);
            if (ids.length === 0) { pool.length = 0; return; }
            if (ids.some((id) => !pool.some((m) => m.ID === id))) throw new Error('Genie\'s Mailpit answered 400 deleting messages');
            for (const id of ids) pool.splice(pool.findIndex((m) => m.ID === id), 1);
        },
        markRead: async (ids) => {
            asked.push(`markRead:${ids.join(',')}`);
            for (const [at, m] of pool.entries()) if (ids.length === 0 || ids.includes(m.ID)) pool[at] = { ...m, Read: true };
        },
    };
    const listeners = new Set<(m: MailpitSummary) => void>();
    const movers = new Set<() => void>();
    const events: MailEventsSource = {
        subscribe: (listener, gone) => {
            listeners.add(listener);
            if (gone) movers.add(gone);
            return { ready: Promise.resolve(), close: () => { listeners.delete(listener); if (gone) movers.delete(gone); } };
        },
    };
    const arrive = (m: MailpitSummary) => { pool.unshift(m); for (const l of [...listeners]) l(m); };
    /** Somebody else took one away: an agent, Mailpit's own limit, its web inbox. */
    const vanish = (id: string) => { pool.splice(pool.findIndex((m) => m.ID === id), 1); for (const l of [...movers]) l(); };
    const port: PersonMailPort = { reader: () => reader, inboxes: () => INBOXES, workspaceName: (id) => NAMES[id] ?? null, events: () => events };
    return { port, reader, asked, listeners, arrive, vanish, overrides, pool };
}
export const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

