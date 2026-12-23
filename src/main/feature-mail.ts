import { GENIE_MAIL_LIST_MAX, type GenieMailItem, type GenieMailList, type GenieMailMessage, type GenieMailSection, type GenieMailSetup } from '../core/genie-mail-inbox.js';
import type { Inbox } from '../core/mail.js';
import { routeMessage, type MailSource, type MailSummary } from '../core/mail-routing.js';
import type { MailEventsSource, MailEventsSubscription } from './mailpit-events.js';
import type { MailSetup } from './mail-setup.js';
import type { MailPort } from './mcp-tools-mail.js';
import type { MailpitMessage, MailpitReader, MailpitSummary } from './mailpit-reader.js';

/**
 * THE PERSON'S GENIE MAIL, IN THE HOST (Tynn #1135): the sidebar Inbox. The owner, 2026-12-18: "The fucking Inbox is for
 * the genie hosted mailpit!!! Not a fucking user directed AgentInbox". It reads the SAME shared Mailpit, through the
 * SAME API reader, as the agents' `mail` tool (Genie Mail G6, main/mcp-tools-mail.ts) — no second mail store. The person
 * sees every workspace's mail (G6: "the person sees every workspace's"); each message is labelled with the Genie Mail
 * inboxes G4's routing puts it in.
 *
 * - The unread count is Mailpit's own. It is read again when a message is opened, when the drawer lists, and when Mailpit's
 *   websocket says mail arrived (G7's subscription, held only while a window listens); then the window is told.
 * - A message is answered as TEXT. Its HTML is never sent to the window: Genie has no HTML sanitiser for mail, and an
 *   app's mail is arbitrary markup. One with only HTML says so (`htmlOnly`); Mailpit's own web inbox shows it.
 */
export interface PersonMailPort {
    /** The shared Mailpit's API, or null when there is none to read. */
    reader(): MailpitReader | null;
    /** Every workspace's inboxes: what a message is routed to. */
    inboxes(): readonly Inbox[];
    /** A workspace's name, as the person knows it. */
    workspaceName(workspaceId: string): string | null;
    /** Mailpit's websocket (G7): new mail. Absent/null = only what is asked is read. */
    events?(): MailEventsSource | null;
    /** Makes and starts Genie's own Mailpit (Tynn #1242). Not used yet. */
    readonly setup?: Pick<MailSetup, 'view' | 'open' | 'onChange'> | undefined;
}

/** The port as the host composes it: the `mail` tool's own port (its reader, its book, its websocket), for every workspace. */
export function personMailPort(mail: Pick<MailPort, 'inboxes' | 'reader' | 'events'>, workspaces: () => ReadonlyArray<{ readonly id: string; readonly name?: string | undefined }>): PersonMailPort {
    return {
        reader: () => mail.reader(),
        inboxes: () => workspaces().flatMap((w) => mail.inboxes(w.id).filter((i) => i.workspaceId === w.id)),
        workspaceName: (id) => workspaces().find((w) => w.id === id)?.name ?? null,
        events: () => mail.events?.() ?? null,
    };
}

const NO_MAILPIT = 'Genie Mail is not running: Genie’s shared Mailpit is not there to read (Services shows it).';
const ID_MAX = 200;
const addresses = (list: ReadonlyArray<{ readonly Address: string }> | null | undefined): string[] => (list ?? []).map((a) => a.Address);
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

function routed(m: MailSummary, inboxes: readonly Inbox[], source: MailSource, name: (id: string) => string | null): { inboxes: string[]; workspaces: string[] } {
    const route = routeMessage(m, inboxes, source);
    const ids = new Set([...route.received, ...route.sent]);
    const mine = inboxes.filter((i) => ids.has(i.id));
    return {
        inboxes: mine.map((i) => i.address),
        workspaces: unique(mine.map((i) => name(i.workspaceId)).filter((n): n is string => typeof n === 'string' && n !== '')),
    };
}

/** A summary as the Inbox lists it. */
export function mailItemOf(s: MailpitSummary, inboxes: readonly Inbox[], source: MailSource, name: (id: string) => string | null): GenieMailItem {
    return {
        id: s.ID,
        from: s.From?.Address || null,
        fromName: s.From?.Name || null,
        to: addresses(s.To),
        subject: typeof s.Subject === 'string' ? s.Subject : '',
        snippet: typeof s.Snippet === 'string' ? s.Snippet : '',
        at: Date.parse(s.Created),
        unread: s.Read !== true,
        attachments: typeof s.Attachments === 'number' ? s.Attachments : 0,
        ...routed(s, inboxes, source, name),
    };
}

/**
 * One message as the Inbox opens it: its text, never its HTML. Mailpit marked it read by being asked for it. Routed on
 * its recipients (the whole message carries no SMTP user, so an inbox that only SENT it is not named here).
 */
export function mailMessageOf(m: MailpitMessage, inboxes: readonly Inbox[], source: MailSource, name: (id: string) => string | null): GenieMailMessage {
    const text = typeof m.Text === 'string' ? m.Text : '';
    const html = typeof m.HTML === 'string' ? m.HTML : '';
    const summaryLike: MailSummary = { ID: m.ID, From: m.From ?? null, To: m.To ?? [], Cc: m.Cc ?? [], Bcc: m.Bcc ?? [] };
    return {
        id: m.ID,
        from: m.From?.Address || null,
        fromName: m.From?.Name || null,
        to: addresses(m.To),
        cc: addresses(m.Cc),
        subject: typeof m.Subject === 'string' ? m.Subject : '',
        snippet: text.replace(/\s+/g, ' ').trim().slice(0, 200),
        at: Date.parse(m.Date),
        unread: false,
        attachments: (m.Attachments ?? []).length,
        attachmentFiles: (m.Attachments ?? []).map((a) => ({ name: a.FileName, size: a.Size })),
        text,
        htmlOnly: text.trim() === '' && html.trim() !== '',
        ...routed(summaryLike, inboxes, source, name),
    };
}

/**
 * MAILPIT DOWN AT THE FIRST READ (Tynn #1142, issue #829): the count is read again after 1 s, then 2 s, 4 s … never more
 * than a minute apart, until a read succeeds, at most `attempts` times (about half an hour). Mailpit's websocket does not
 * open a socket again that never opened, so without this a Genie that started before its Mailpit showed no Inbox count
 * until the person opened the drawer.
 *
 * QUIETLY: each notice is a `local-features` push and a new snapshot in every window, so a read tells the window only when
 * what section() reports has changed; a retry that fails again tells nobody. And only where a Mailpit is CONFIGURED: no
 * reader means the registry has no shared Mailpit, so nothing is polled. Creating one is a change of the engines, whose
 * snapshot asks section(), which reads it then.
 */
export const PERSON_MAIL_RETRY = { firstMs: 1000, maxMs: 60_000, attempts: 30 } as const;

export class PersonMail {
    readonly #port: PersonMailPort | null;
    readonly #onChange: () => void;
    #unread: number | null = null;
    #available = false;
    #changed = 0;
    /** What the window was last told (section()'s own words, as one string); `null`: the drawer has seen something it has not. */
    #told: string | null;
    /** A read has succeeded once: from then on the websocket and the drawer keep the count (no more retries). */
    #succeeded = false;
    #retry: ReturnType<typeof setTimeout> | null = null;
    #retries = 0;
    #closed = false;
    #refreshing: Promise<void> | null = null;
    #subscription: MailEventsSubscription | null = null;
    /** Watching, and the websocket never opened: subscribed again once a read succeeds. */
    #watching = false;
    #socketDown = false;
    /** Which watch is current: an older watch's stop never stops a newer one (its subscription may have been renewed). */
    #watchToken = 0;

    constructor(port: PersonMailPort | null, onChange: () => void) {
        this.#port = port;
        this.#onChange = onChange;
        this.#told = this.#says();
    }

    /** What the snapshot carries. The first call with a Mailpit configured reads the count, and the window is told once it is known. */
    section(): Pick<GenieMailSection, 'unread' | 'available' | 'changed' | 'setup'> {
        // Once a read has failed its retries carry on by themselves; a snapshot never adds one.
        if (!this.#succeeded && !this.#closed && this.#refreshing === null && this.#retries === 0 && this.#port?.reader()) this.#refreshAndTell();
        return { unread: this.#unread, available: this.#available, changed: this.#changed };
    }

    /** Read Mailpit's unread count again. One read at a time; a failure is no count, never a made-up 0. */
    refresh(): Promise<void> {
        if (this.#refreshing) return this.#refreshing;
        const work = (async () => {
            const reader = this.#port?.reader() ?? null;
            if (!reader) { this.#available = false; this.#unread = null; this.#retries = 0; return; }
            try {
                this.#count(await reader.page({ start: 0, limit: GENIE_MAIL_LIST_MAX }));
                this.#available = true;
                this.#readOnce();
            } catch {
                this.#available = false;
                this.#unread = null;
                this.#retryLater();
            }
        })().finally(() => { this.#refreshing = null; });
        this.#refreshing = work;
        return work;
    }

    /** What Mailpit caught, newest first (its own order), every workspace's. */
    async setUp(): Promise<GenieMailSetup | null> { return null; }

    async list(limit: number = GENIE_MAIL_LIST_MAX, _options: { readonly setUp?: boolean } = {}): Promise<GenieMailList> {
        const reader = this.#port?.reader() ?? null;
        if (!reader) {
            this.#available = false;
            this.#unread = null;
            return { items: [], total: 0, problem: NO_MAILPIT };
        }
        const page = await reader.page({ start: 0, limit: Math.max(1, Math.min(GENIE_MAIL_LIST_MAX, Math.floor(limit))) });
        this.#count(page);
        this.#available = true;
        this.#readOnce();
        if (this.#says() !== this.#told) this.#told = null; // only the drawer that asked has this answer: the next read tells the window
        const inboxes = this.#port!.inboxes();
        const name = (id: string) => this.#port!.workspaceName(id);
        return { items: page.messages.map((s) => mailItemOf(s, inboxes, reader.source, name)), total: page.total };
    }

    /** One message, as text. Mailpit marks it read; the count is read again and the window told. */
    async read(id: string): Promise<GenieMailMessage> {
        if (typeof id !== 'string' || id.trim() === '' || id.length > ID_MAX) throw new Error('mail.read needs a message id, from the Inbox’s list');
        const reader = this.#port?.reader() ?? null;
        if (!reader) throw new Error(NO_MAILPIT);
        const message = await reader.message(id);
        const view = mailMessageOf(message, this.#port!.inboxes(), reader.source, (w) => this.#port!.workspaceName(w));
        await this.refresh();
        this.#tell(true);
        return view;
    }

    /** Listen to Mailpit's websocket while a window listens: each new message reads the count again and tells the window. */
    watch(): () => void {
        this.#stopWatching();
        this.#watching = true;
        const token = ++this.#watchToken;
        this.#refreshAndTell();
        this.#subscribe();
        return () => { if (this.#watchToken === token && this.#watching) this.#stopWatching(); };
    }

    close(): void {
        this.#closed = true;
        if (this.#retry) { clearTimeout(this.#retry); this.#retry = null; }
        this.#stopWatching();
    }

    #subscribe(): MailEventsSubscription | null {
        const events = this.#port?.events?.() ?? null;
        this.#socketDown = events === null;
        if (!events) return null;
        const subscription = events.subscribe(() => {
            this.#changed += 1;
            this.#refreshAndTell();
        });
        this.#subscription = subscription;
        // A socket that never opened is not opened again by MailpitEvents: subscribed again once a read succeeds.
        subscription.ready.catch(() => { if (this.#subscription === subscription) this.#socketDown = true; });
        return subscription;
    }

    #stopWatching(): void {
        this.#watching = false;
        this.#socketDown = false;
        const s = this.#subscription;
        this.#subscription = null;
        s?.close();
    }

    /** A read succeeded: no more retries; a watch whose socket never opened subscribes again. */
    #readOnce(): void {
        this.#succeeded = true;
        this.#retries = 0;
        if (this.#retry) { clearTimeout(this.#retry); this.#retry = null; }
        if (this.#watching && this.#socketDown && !this.#closed) {
            const old = this.#subscription;
            this.#subscription = null;
            old?.close();
            this.#subscribe();
        }
    }

    /** A read failed before any succeeded: try again later, with a growing, bounded delay (PERSON_MAIL_RETRY). */
    #retryLater(): void {
        if (this.#succeeded || this.#closed || this.#retry !== null || this.#retries >= PERSON_MAIL_RETRY.attempts) return;
        const delay = Math.min(PERSON_MAIL_RETRY.maxMs, PERSON_MAIL_RETRY.firstMs * 2 ** this.#retries);
        this.#retries += 1;
        this.#retry = setTimeout(() => {
            this.#retry = null;
            this.#refreshAndTell();
        }, delay);
        this.#retry.unref?.();
    }

    /** What section() reports, as one string to compare. */
    #says(): string { return JSON.stringify([this.#unread, this.#available, this.#changed]); }

    /** Tell the window, when what section() reports is not what it was last told (`always`: whatever it was). */
    #tell(always = false): void {
        const says = this.#says();
        if (!always && says === this.#told) return;
        this.#told = says;
        this.#onChange();
    }

    #refreshAndTell(): void { void this.refresh().then(() => this.#tell(), () => {}); }

    #count(page: { messages: readonly MailpitSummary[]; unread?: number }): void {
        this.#unread = typeof page.unread === 'number' && Number.isFinite(page.unread) && page.unread >= 0 ? page.unread : page.messages.filter((m) => m.Read !== true).length;
    }
}
