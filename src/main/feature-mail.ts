import { GENIE_MAIL_LIST_MAX, MAIL_HTML_MAX, setupWords, type GenieMailFile, type GenieMailItem, type GenieMailList, type GenieMailDetails, type GenieMailMessage, type GenieMailPictures, type GenieMailSection, type GenieMailSetup, type GenieMailSource } from '../core/genie-mail-inbox.js';
import { idsShown, keptDays, MAIL_KEPT_FIRST, MAIL_KEPT_KEY, mailGroups, olderMail, whoseMail, type GenieMailDone, type GenieMailWhose, type MailShow } from '../core/genie-mail-keep.js';
import { bodiesOf, headersOf, sentHeaders, MAIL_FILE_MAX, MAIL_FILE_PIECE, MAIL_RAW_LOOKED_AT, MAIL_RAW_SHOWN, MAIL_TEXT_MAX } from '../core/mail-source.js';
import type { Inbox } from '../core/mail.js';
import { routeMessage, type MailSource, type MailSummary } from '../core/mail-routing.js';
import type { MailEventsSource, MailEventsSubscription } from './mailpit-events.js';
import { inlinePictures, remotePictures, type PictureFetch } from './mail-pictures.js';
import type { MailSetup } from './mail-setup.js';
import type { MailPort } from './mcp-tools-mail.js';
import { summaries, type MailpitMessage, type MailpitPart, type MailpitReader, type MailpitSummary } from './mailpit-reader.js';
import type { SettingsStore } from './settings-store.js';

/**
 * THE PERSON'S GENIE MAIL, IN THE HOST (Tynn #1135): the sidebar Inbox. The owner, 2026-12-18: "The fucking Inbox is for
 * the genie hosted mailpit!!! Not a fucking user directed AgentInbox". It reads the SAME shared Mailpit, through the
 * SAME API reader, as the agents' `mail` tool (Genie Mail G6, main/mcp-tools-mail.ts) — no second mail store. The person
 * sees every workspace's mail (G6: "the person sees every workspace's"); each message is labelled with the Genie Mail
 * inboxes G4's routing puts it in.
 *
 * - The unread count is Mailpit's own. It is read again when a message is opened, when the drawer lists, and when Mailpit's
 *   websocket says mail arrived (G7's subscription, held only while a window listens); then the window is told.
 * - A message is answered with its text, its HTML as the mail has it, and the pictures that came in it (Tynn #1247). Nothing it
 *   names is fetched by reading it. The window makes the HTML safe to look at (renderer/mail-html.ts); a remote picture is
 *   fetched when the person asks (main/mail-pictures.ts).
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
    /** `mail.gen` leads to the Mailpit that is read here (Tynn #1242); absent = it does not. */
    webInbox?(): boolean;
    /** One remote picture of a mail (Tynn #1247). Absent = this host fetches none. */
    readonly fetchPicture?: PictureFetch | undefined;
    /** Makes and starts Genie's own Mailpit when there is none to read (Tynn #1242). Absent = nobody here can. */
    readonly setup?: Pick<MailSetup, 'view' | 'open' | 'onChange'> | undefined;
    /** How long mail is kept (Tynn #1431). Absent = nothing goes by age here, and nobody is asked. */
    readonly keep?: MailKeepPort | undefined;
}

export interface MailKeepPort {
    /** `null` = nothing goes by age. */
    days(): number | null;
    /** Somebody chose, "No time limit" included. */
    chosen(): boolean;
    choose(value: string): Promise<void>;
    onChange(listener: () => void): () => void;
}

/** The setting as Genie Mail reads it. A value in the file is a choice; the default alone is none. */
export function settingsMailKeep(settings: Pick<SettingsStore, 'get' | 'set' | 'data' | 'onChange'>): MailKeepPort {
    return {
        days: () => keptDays(settings.get(MAIL_KEPT_KEY)),
        chosen: () => MAIL_KEPT_KEY in settings.data().values,
        choose: (value) => settings.set(MAIL_KEPT_KEY, value),
        onChange: (listener) => settings.onChange((key) => { if (key === MAIL_KEPT_KEY) listener(); }),
    };
}

/** The port as the host composes it: the `mail` tool's own port (its reader, its book, its websocket), for every workspace. */
export function personMailPort(mail: Pick<MailPort, 'inboxes' | 'reader' | 'events' | 'webInbox'>, workspaces: () => ReadonlyArray<{ readonly id: string; readonly name?: string | undefined }>, setup?: MailSetup | null, fetchPicture?: PictureFetch, keep?: MailKeepPort): PersonMailPort {
    return {
        reader: () => mail.reader(),
        inboxes: () => workspaces().flatMap((w) => mail.inboxes(w.id).filter((i) => i.workspaceId === w.id)),
        workspaceName: (id) => workspaces().find((w) => w.id === id)?.name ?? null,
        events: () => mail.events?.() ?? null,
        webInbox: () => mail.webInbox?.() === true,
        ...(setup ? { setup } : {}),
        ...(fetchPicture ? { fetchPicture } : {}),
        ...(keep ? { keep } : {}),
    };
}

const NOT_RUNNING = 'Genie Mail is not running here.';
const ID_MAX = 200;
/** How many mails a request may name, and how many are asked of Mailpit at once: what stops half way has done whole parts. */
const NAMED_MAX = 20_000;
const PART = 100;
/** What is older goes every hour; a Mailpit that did not answer is tried again sooner. */
const SWEEP_MS = 3_600_000;
const SWEEP_AGAIN_MS = 5 * 60_000;
const TOO_LARGE = `that file is larger than ${MAIL_FILE_MAX / 1024 / 1024} MB, which is more than Genie saves`;
function mailId(id: unknown): void {
    if (typeof id !== 'string' || id.trim() === '' || id.length > ID_MAX) throw new Error('a mail is read by its message id, from the Inbox’s list');
}
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Everything Mailpit holds, each once: one that arrives while the pages are read moves the rest along. */
async function everyMail(reader: MailpitReader): Promise<MailpitSummary[]> {
    const all = new Map<string, MailpitSummary>();
    for await (const m of summaries(reader)) if (!all.has(m.ID)) all.set(m.ID, m);
    return [...all.values()];
}
/** Which mail a request is about. Anything that names no workspace is refused: it would mean every mail. */
export function mailShow(show: unknown): MailShow {
    if (show === undefined || show === null) return null;
    if (typeof show !== 'string' || show.length > ID_MAX) throw new Error('Nothing was done: it did not say which workspace’s mail');
    return show;
}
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

type MailOwn = Pick<GenieMailDetails, 'bodies' | 'sent'>;
const NOT_READ: MailOwn = { bodies: { text: null, html: null }, sent: null };
const fileOf = (a: MailpitPart) => ({ name: a.FileName, size: a.Size, type: a.ContentType, part: a.PartID });

/**
 * One message as the Inbox opens it, but for its HTML (`read` adds that). Mailpit marked it read by being asked for it. Routed on
 * its recipients (the whole message carries no SMTP user, so an inbox that only SENT it is not named here).
 */
export function mailMessageOf(m: MailpitMessage, inboxes: readonly Inbox[], source: MailSource, name: (id: string) => string | null, own: MailOwn = NOT_READ): GenieMailMessage {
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
        attachmentFiles: [...(m.Attachments ?? []).map((a) => fileOf(a)), ...(m.Inline ?? []).map((a) => ({ ...fileOf(a), inline: true }))],
        text: text.slice(0, MAIL_TEXT_MAX),
        ...(text.length > MAIL_TEXT_MAX ? { textCut: true } : {}),
        details: { bcc: addresses(m.Bcc), replyTo: addresses(m.ReplyTo), returnPath: m.ReturnPath ?? '', messageId: m.MessageID ?? '', size: m.Size, ...own },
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
    /** Genie Mail was being set up when last looked: ready now, an open drawer lists. */
    #settingUp = false;
    readonly #offSetup: (() => void) | undefined;
    readonly #offKeep: (() => void) | undefined;
    /** Deleting and marking go one after the other: Mailpit refuses a list that names a mail another one just took. */
    #turn: Promise<unknown> = Promise.resolve();
    #sweep: ReturnType<typeof setTimeout> | null = null;

    constructor(port: PersonMailPort | null, onChange: () => void) {
        this.#port = port;
        this.#onChange = onChange;
        this.#told = this.#says();
        this.#offSetup = port?.setup?.onChange(() => this.#setupMoved());
        this.#offKeep = port?.keep?.onChange(() => this.#sweepIn(0));
        if (port?.keep) this.#sweepIn(0);
    }

    /** What the snapshot carries. The first call with a Mailpit configured reads the count, and the window is told once it is known. */
    section(): Pick<GenieMailSection, 'unread' | 'available' | 'changed' | 'setup'> {
        // Once a read has failed its retries carry on by themselves; a snapshot never adds one.
        if (!this.#succeeded && !this.#closed && this.#refreshing === null && this.#retries === 0 && this.#port?.reader()) this.#refreshAndTell();
        const setup = this.#port?.setup?.view() ?? null;
        return { unread: this.#unread, available: this.#available, changed: this.#changed, ...(setup ? { setup } : {}) };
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

    /**
     * What Mailpit caught, newest first (its own order), every workspace's or `show`'s. None to read: Genie sets its own up (Tynn #1242)
     * and the answer is how that stands. `setUp: false`: a caller who may not have it done.
     */
    async list(limit: number = GENIE_MAIL_LIST_MAX, options: { readonly setUp?: boolean; readonly show?: MailShow | undefined } = {}): Promise<GenieMailList> {
        const reader = this.#port?.reader() ?? null;
        const setup = options.setUp === false ? undefined : this.#port?.setup;
        let page: Awaited<ReturnType<MailpitReader['page']>> | null = null;
        try {
            page = await reader?.page({ start: 0, limit: Math.max(1, Math.min(GENIE_MAIL_LIST_MAX, Math.floor(limit))) }) ?? null;
        } catch (error) {
            if (!setup) throw error;
        }
        if (!reader || !page) {
            this.#available = false;
            this.#unread = null;
            await setup?.open('inbox');
            const now = setup?.view() ?? null;
            return { items: [], total: 0, problem: now ? setupWords(now) : NOT_RUNNING, ...(now ? { setup: now } : {}) };
        }
        this.#count(page);
        this.#available = true;
        this.#readOnce();
        if (this.#says() !== this.#told) this.#told = null; // only the drawer that asked has this answer: the next read tells the window
        const inboxes = this.#port!.inboxes();
        const name = (id: string) => this.#port!.workspaceName(id);
        const most = Math.max(1, Math.min(GENIE_MAIL_LIST_MAX, Math.floor(limit))), show = options.show ?? null;
        if (page.total === 0) return { items: [], total: 0 };
        const all = page.total > page.messages.length ? await everyMail(reader) : page.messages;
        const whose = whoseMail(all, inboxes, reader.source, name), shown = new Set(idsShown(whose, show));
        const unread = new Set(all.filter((m) => m.Read !== true).map((m) => m.ID));
        return {
            items: all.filter((m) => shown.has(m.ID)).slice(0, most).map((s) => mailItemOf(s, inboxes, reader.source, name)),
            total: page.total, unread: unread.size, show, groups: mailGroups(whose, unread, inboxes),
            // Nobody chose how long mail is kept: what the choice would mean for what is here.
            ...(this.#port!.keep && !this.#port!.keep.chosen() ? { askKeep: { days: MAIL_KEPT_FIRST, older: olderMail(all, MAIL_KEPT_FIRST, Date.now()).length } } : {}),
        };
    }

    #reader(): MailpitReader {
        const reader = this.#port?.reader() ?? null;
        if (!reader) throw new Error(NOT_RUNNING);
        return reader;
    }

    /** Every mail, by workspace: what the question before emptying counts, and the ids its answer names. */
    async whose(): Promise<GenieMailWhose> {
        const reader = this.#reader();
        return whoseMail(await everyMail(reader), this.#port!.inboxes(), reader.source, (id) => this.#port!.workspaceName(id));
    }

    /** Deletes exactly these, for good. */
    async remove(ids: readonly string[]): Promise<GenieMailDone> {
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > NAMED_MAX || ids.some((id) => typeof id !== 'string' || id.trim() === '' || id.length > ID_MAX)) throw new Error('No mail was deleted: a delete names the mails, by their ids from the Inbox’s list');
        const reader = this.#reader();
        return await this.#next(() => this.#remove(reader, [...new Set(ids)]));
    }

    /** Marks read what is unread now of what is shown, and nothing that comes after. */
    async readAll(show: MailShow = null): Promise<GenieMailDone> {
        const reader = this.#reader();
        return await this.#next(async () => {
            const unread = (all: readonly MailpitSummary[]) => all.filter((m) => m.Read !== true).map((m) => m.ID);
            const now = await everyMail(reader);
            const shown = new Set(idsShown(whoseMail(now, this.#port!.inboxes(), reader.source, () => null), show));
            const ids = new Set(unread(now).filter((id) => shown.has(id)));
            if (ids.size === 0) return { did: 'read', asked: 0, left: 0 };
            const came = await this.#inParts(async () => unread(await everyMail(reader)).filter((id) => ids.has(id)), (part) => reader.markRead(part));
            await this.#moved();
            return { did: 'read', asked: ids.size, ...came };
        });
    }

    #next<T>(work: () => Promise<T>): Promise<T> {
        const mine = this.#turn.then(work);
        this.#turn = mine.catch(() => {});
        return mine;
    }

    async #remove(reader: MailpitReader, ids: readonly string[]): Promise<GenieMailDone> {
        const asked = new Set(ids);
        const came = await this.#inParts(async () => (await everyMail(reader)).filter((m) => asked.has(m.ID)).map((m) => m.ID), (part) => reader.remove(part));
        await this.#moved();
        return { did: 'delete', asked: asked.size, ...came };
    }

    /**
     * A part at a time, each named from what Mailpit lists right before it: it refuses a whole list over one mail that is gone.
     * What is left is read from it as well, never counted here.
     */
    async #inParts(still: () => Promise<string[]>, act: (part: readonly string[]) => Promise<void>): Promise<Pick<GenieMailDone, 'left' | 'problem'>> {
        try {
            let rest = await still();
            while (rest.length > 0) {
                await act(rest.slice(0, PART));
                const next = await still();
                if (next.length >= rest.length) return { left: next.length, problem: 'Mailpit answered, and they are still there' };
                rest = next;
            }
            return { left: 0 };
        } catch (error) {
            const left = await still().then((rest) => rest.length, () => null);
            return left === 0 ? { left } : { left, problem: words(error) };
        }
    }

    /** What Mailpit holds changed by our hand: counted again, and every window told, an open Inbox to list again. */
    async #moved(): Promise<void> {
        this.#changed += 1;
        await this.#refreshing; // one that began before is not the answer
        await this.refresh();
        this.#tell(true);
    }

    #sweepIn(ms: number): void {
        if (this.#closed) return;
        if (this.#sweep) clearTimeout(this.#sweep);
        this.#sweep = setTimeout(() => {
            this.#sweep = null;
            void this.#sweepNow().catch(() => false).then((went) => { if (this.#sweep === null) this.#sweepIn(went ? SWEEP_MS : SWEEP_AGAIN_MS); });
        }, ms);
        this.#sweep.unref?.();
    }

    /** What is older than the person keeps it goes. True when there is nothing to try again soon. */
    async #sweepNow(): Promise<boolean> {
        const keep = this.#port?.keep, reader = this.#port?.reader() ?? null;
        if (!keep || !reader) return false;
        if (!keep.chosen()) {
            // Before the choice nothing goes. An empty Genie Mail has nothing to ask about: it starts with the usual days.
            const page = await reader.page({ start: 0, limit: 1 });
            if (page.total === 0 && page.messages.length === 0 && !keep.chosen()) await keep.choose(String(MAIL_KEPT_FIRST));
            return true;
        }
        return await this.#next(async () => {
            // Read here, not before the wait: the person may have chosen otherwise meanwhile.
            const days = this.#closed ? null : keep.days();
            if (days === null) return true;
            const old = olderMail(await everyMail(reader), days, Date.now());
            return old.length === 0 || (await this.#remove(reader, old)).problem === undefined;
        });
    }

    /** The person's press on what the drawer offers (Start, Try again): how it stands then. */
    async setUp(): Promise<GenieMailSetup | null> {
        if (!this.#port?.setup) throw new Error(NOT_RUNNING);
        await this.#port.setup.open('person');
        return this.#port.setup.view();
    }

    async #message(id: string): Promise<{ reader: MailpitReader; message: MailpitMessage }> {
        mailId(id);
        const reader = this.#reader();
        return { reader, message: await reader.message(id) };
    }

    /** A message's remote pictures: the person asked for them. Only what this message names is fetched. */
    async pictures(id: string, urls: readonly unknown[]): Promise<GenieMailPictures> {
        const fetchPicture = this.#port?.fetchPicture;
        if (!fetchPicture) throw new Error('this Genie fetches no pictures');
        const { message } = await this.#message(id);
        return { id, pictures: await remotePictures(typeof message.HTML === 'string' ? message.HTML : '', Array.isArray(urls) ? urls : [], fetchPicture) };
    }

    /** One message. Mailpit marks it read; the count is read again and the window told. */
    async read(id: string): Promise<GenieMailMessage> {
        const { reader, message } = await this.#message(id);
        const view = mailMessageOf(message, this.#port!.inboxes(), reader.source, (w) => this.#port!.workspaceName(w), await this.#own(reader, id));
        await this.refresh();
        this.#tell(true);
        const html = typeof message.HTML === 'string' ? message.HTML : '';
        const drawn = html.trim() !== '' && html.length <= MAIL_HTML_MAX;
        const inline = drawn && reader.part ? await inlinePictures(html, message.Inline ?? [], (part) => reader.part!(id, part)) : {};
        return {
            ...view,
            ...(view.htmlOnly && this.#port?.webInbox?.() ? { webInbox: true } : {}),
            ...(drawn ? { html } : html.length > MAIL_HTML_MAX ? { htmlTooLarge: true } : {}),
            ...(Object.keys(inline).length > 0 ? { inline } : {}),
        };
    }

    /** What the app wrote itself (Tynn #498): Mailpit makes a text from the HTML, and headers, and does not say so. Not known when its source is not read. */
    async #own(reader: MailpitReader, id: string): Promise<MailOwn> {
        const read = await reader.raw?.(id, MAIL_RAW_LOOKED_AT).catch(() => null) ?? null;
        if (!read) return NOT_READ;
        const raw = Buffer.from(read.bytes).toString('latin1');
        return { bodies: bodiesOf(raw, read.whole), sent: sentHeaders(raw) };
    }

    #rawOf(id: string): { reader: MailpitReader; raw: NonNullable<MailpitReader['raw']> } {
        mailId(id);
        const reader = this.#reader();
        if (!reader.raw) throw new Error('this Genie Mail hands out no source');
        return { reader, raw: reader.raw.bind(reader) };
    }

    /** The mail as it was sent (Tynn #498), the first MAIL_RAW_SHOWN of it. */
    async source(id: string): Promise<GenieMailSource> {
        const { bytes, whole } = await this.#rawOf(id).raw(id, MAIL_RAW_SHOWN), raw = Buffer.from(bytes).toString('utf8');
        return { id, raw, cut: !whole, headers: headersOf(raw) };
    }

    /** One piece of a file of it, or of the mail itself (`part: null`), from this byte on. Only a part it has is asked of Mailpit. */
    async file(id: string, part: string | null, from: number): Promise<GenieMailFile> {
        const bytes = part === null ? await this.#wholeMail(id) : await this.#partOf(id, part);
        if (!Number.isSafeInteger(from) || from < 0 || from > bytes.byteLength) throw new Error('there is no such place in that file');
        const end = Math.min(bytes.byteLength, from + MAIL_FILE_PIECE);
        return { id, part, base64: Buffer.from(bytes.subarray(from, end)).toString('base64'), next: end < bytes.byteLength ? end : null };
    }

    async #wholeMail(id: string): Promise<Uint8Array> {
        const { bytes, whole } = await this.#rawOf(id).raw(id, MAIL_FILE_MAX);
        if (!whole) throw new Error(TOO_LARGE);
        return bytes;
    }

    async #partOf(id: string, part: string): Promise<Uint8Array> {
        const { reader, message } = await this.#message(id), has = [...(message.Attachments ?? []), ...(message.Inline ?? [])].find((a) => a.PartID === part);
        if (!has || !reader.part) throw new Error('that mail has no such file');
        if (has.Size > MAIL_FILE_MAX) throw new Error(TOO_LARGE);
        return await reader.part(id, part);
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
        if (this.#sweep) { clearTimeout(this.#sweep); this.#sweep = null; }
        this.#offKeep?.();
        this.#offSetup?.();
        this.#stopWatching();
    }

    /** Each step is told. Ready: the count is read, and an open drawer lists. */
    #setupMoved(): void {
        if (this.#closed) return;
        const now = this.#port?.setup?.view() ?? null;
        const ready = this.#settingUp && now === null;
        this.#settingUp = now !== null;
        if (!ready) { this.#tell(); return; }
        this.#changed += 1;
        this.#refreshAndTell();
    }

    #subscribe(): MailEventsSubscription | null {
        const events = this.#port?.events?.() ?? null;
        this.#socketDown = events === null;
        if (!events) return null;
        const moved = (): void => {
            this.#changed += 1;
            this.#refreshAndTell();
        };
        const subscription = events.subscribe(moved, moved);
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
    #says(): string { return JSON.stringify([this.#unread, this.#available, this.#changed, this.#port?.setup?.view() ?? null]); }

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
