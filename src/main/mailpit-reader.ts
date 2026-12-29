import type { MailSource, MailSummary } from '../core/mail-routing.js';

/**
 * GENIE'S SHARED MAILPIT, READ THROUGH ITS API ON LOOPBACK (Genie Mail G6, Tynn #492). Only what the `mail` tool needs:
 * pages of message summaries (newest first, Mailpit's own order), one message, its headers, and deleting messages.
 * Which messages are whose is NOT decided here: the tool routes each summary (core/mail-routing.ts) before it asks for
 * a message, so another workspace's message is never fetched, and never marked read by being fetched.
 */
interface Address { readonly Address: string; readonly Name?: string }

/** A message as Mailpit lists it (GET /api/v1/messages, /api/v1/search). */
export interface MailpitSummary extends MailSummary {
    readonly MessageID: string;
    readonly Read: boolean;
    readonly ReplyTo: readonly Address[];
    readonly Subject: string;
    readonly Created: string;
    readonly Size: number;
    /** How many attachments. */
    readonly Attachments: number;
    readonly Snippet: string;
}

export interface MailpitPart {
    readonly PartID: string;
    readonly FileName: string;
    readonly ContentType: string;
    readonly ContentID: string;
    readonly Size: number;
}

/** One message, whole (GET /api/v1/message/{ID}). */
export interface MailpitMessage {
    readonly ID: string;
    readonly MessageID: string;
    readonly From?: Address | null | undefined;
    readonly To: readonly Address[];
    readonly Cc: readonly Address[];
    readonly Bcc: readonly Address[];
    readonly ReplyTo: readonly Address[];
    readonly ReturnPath: string;
    readonly Subject: string;
    readonly Date: string;
    readonly Tags?: readonly string[] | null | undefined;
    readonly Size: number;
    readonly Text: string;
    readonly HTML: string;
    readonly Inline: readonly MailpitPart[];
    readonly Attachments: readonly MailpitPart[];
}

export interface MailpitReader {
    /** Where these messages were read: Genie's shared Mailpit, whose send API is closed (G2), so a Username is SMTP's. */
    readonly source: MailSource;
    /** A page of summaries, newest first; with `search`, Mailpit's own search. */
    page(options: { start: number; limit: number; search?: string }): Promise<{ messages: MailpitSummary[]; total: number; /** Mailpit's unread count, when it reports one. */ unread?: number }>;
    message(id: string): Promise<MailpitMessage>;
    /** One part of a message (GET /api/v1/message/{ID}/part/{PartID}): its bytes. */
    part?(id: string, partId: string): Promise<Uint8Array>;
    /** The mail as it was sent (GET /api/v1/message/{ID}/raw), no more than `max` bytes of it; `whole`: that was all. Does not mark it read. */
    raw?(id: string, max: number): Promise<{ readonly bytes: Uint8Array; readonly whole: boolean }>;
    headers(id: string): Promise<Record<string, string[]>>;
    /** Deletes these. Refuses an empty list (`named`), and so does `markRead`. */
    remove(ids: readonly string[]): Promise<void>;
    markRead(ids: readonly string[]): Promise<void>;
}

const PAGE = 200;
/** How far back a reading of everything goes: past the 500 Mailpit keeps, never without an end. */
const SCAN_LIMIT = 20_000;

/** Summaries newest first, page by page, as far back as SCAN_LIMIT. */
export async function* summaries(reader: MailpitReader, search?: string): AsyncGenerator<MailpitSummary> {
    for (let start = 0; start < SCAN_LIMIT; start += PAGE) {
        const page = await reader.page({ start, limit: PAGE, ...(search ? { search } : {}) });
        yield* page.messages;
        if (page.messages.length < PAGE) return;
    }
}

/**
 * MAILPIT READS "NO IDS" AS EVERY MAIL (Tynn #1431; measured in test/mailpit-measure/mail-empty-1431.accept.ts): it deletes them
 * all, or marks them all read, and answers ok. So a list is sent only when it names something, and nothing blank. Refused here,
 * where every caller passes: the person's Inbox, what goes by age, and the agents' `mail` tool.
 */
function named(ids: readonly string[]): readonly string[] {
    if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string' || id.trim() === '')) throw new Error('no mail was named, and Mailpit would take that as every mail; nothing was done');
    return ids;
}

/** The shared Mailpit's source: its send API has Genie's own credential, so its Usernames are authenticated SMTP users. */
export const SHARED_MAIL_SOURCE: MailSource = { id: 'shared', sendApiClosed: true };

export function mailpitReader(baseUrl: string, fetchImpl: typeof fetch = fetch): MailpitReader {
    const base = baseUrl.replace(/\/+$/, '');
    const json = async <T>(path: string, init?: RequestInit): Promise<T> => {
        const res = await fetchImpl(`${base}${path}`, init);
        if (!res.ok) throw new Error(`Genie's Mailpit answered ${res.status} for ${path.split('?')[0]}`);
        return (await res.json()) as T;
    };
    const id = (value: string) => encodeURIComponent(value);
    return {
        source: SHARED_MAIL_SOURCE,
        page: async ({ start, limit, search }) => {
            const query = new URLSearchParams({ start: String(start), limit: String(limit), ...(search ? { query: search } : {}) });
            const r = await json<{ messages?: MailpitSummary[] | null; total?: number; messages_count?: number; unread?: number }>(`/api/v1/${search ? 'search' : 'messages'}?${query}`);
            // `unread`: the whole mailbox's unread count, as Mailpit reports it (the Inbox's count, Tynn #1135).
            return { messages: r.messages ?? [], total: r.messages_count ?? r.total ?? 0, ...(typeof r.unread === 'number' ? { unread: r.unread } : {}) };
        },
        message: (messageId) => json<MailpitMessage>(`/api/v1/message/${id(messageId)}`),
        part: async (messageId, partId) => {
            const res = await fetchImpl(`${base}/api/v1/message/${id(messageId)}/part/${id(partId)}`);
            if (!res.ok) throw new Error(`Genie's Mailpit answered ${res.status} for a part of a message`);
            return new Uint8Array(await res.arrayBuffer());
        },
        raw: async (messageId, max) => {
            const res = await fetchImpl(`${base}/api/v1/message/${id(messageId)}/raw`);
            if (!res.ok || !res.body) throw new Error(`Genie's Mailpit answered ${res.status} for the source of a message`);
            const pieces: Uint8Array[] = [];
            let size = 0;
            // Leaving the loop early stops the answer.
            for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
                pieces.push(piece);
                size += piece.byteLength;
                if (size > max) break;
            }
            return { bytes: new Uint8Array(Buffer.concat(pieces).subarray(0, max)), whole: size <= max };
        },
        headers: (messageId) => json<Record<string, string[]>>(`/api/v1/message/${id(messageId)}/headers`),
        remove: async (ids) => {
            const body = JSON.stringify({ IDs: named(ids) });
            const res = await fetchImpl(`${base}/api/v1/messages`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body });
            if (!res.ok) throw new Error(`Genie's Mailpit answered ${res.status} deleting messages`);
        },
        markRead: async (ids) => {
            const body = JSON.stringify({ IDs: named(ids), Read: true });
            const res = await fetchImpl(`${base}/api/v1/messages`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
            if (!res.ok) throw new Error(`Genie's Mailpit answered ${res.status} marking messages read`);
        },
    };
}
