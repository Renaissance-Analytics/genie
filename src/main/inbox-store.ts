import { renameOver } from '../core/atomic-rename.js';
import { createHash, randomUUID } from 'node:crypto';
import { InvolvingCache, cursorOf, hasWrittenIn, mailAfter, receiptsOf, unreadOf } from '../core/inbox-read.js';
import { constants as fsConstants } from 'node:fs';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { appSenderId, isAppSender, readAppSender, type AppMessageMeta } from '../core/app-inbox.js';
import { ATTACHMENT_LIMITS, HUMAN, attachmentRefusal, isExecutableName, pausedAgentReply, type InboxSessionProbe, type Participant } from '../core/inbox.js';
import { asAgentId } from '../core/identity.js';
import { sequenceV1Mail, type V1InboxPlan } from '../core/v1-inbox.js';
import { runtimeDir } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';
import { confineRead, confineWrite } from './workspace-confine.js';

/**
 * AGENTINBOX — the durable half (§6.4).
 *
 * One JSON file under the runtime directory holds every message's envelope and every
 * participant's read cursor, written atomically the way `store.ts` writes agent records; the
 * attachment BYTES live beside it, content-addressed, so a file sent twice is stored once and a
 * recipient reads it after the sender's copy is gone.
 *
 * ## Read semantics, which are the whole point
 *
 * - A participant's cursor is the `seq` of the last message they ACKNOWLEDGED. `receive` with
 *   the default `acknowledge: true` advances it to the last message of the page it returned.
 *   The host also acknowledges a captured batch after the provider
 *   accepts the actual mail (markDelivered); a queued or refused prompt is never acknowledged.
 * - The cursor REWINDS. `receive({ cursor: n })` pages from `n` regardless of the committed
 *   position, and acknowledging that page recommits from there — possibly backwards. That is
 *   the recovery path for mail marked read that did not reach you.
 * - A read receipt is written when a RECIPIENT's acknowledged receive returns the message. The
 *   sender sees `readAt`; `null` means unread, which is a fact, not a dash.
 *
 * ## Long-poll
 *
 * `receive({ wait: true })` with nothing unread parks a waiter; `send` wakes the waiters whose
 * participant the new message is for, and only those. A timeout resolves empty with the cursor
 * untouched. One blocking call replaces a poll loop; the reminder surface in the UI is what
 * nags, never this store.
 */

export interface StoredAttachment {
    readonly id: string;
    readonly name: string;
    readonly size: number;
    readonly sha256: string;
}

export interface InboxMessage {
    /** Monotonic, store-wide. The cursor is a `seq`. */
    readonly seq: number;
    readonly id: string;
    readonly from: Participant;
    readonly to: Participant;
    readonly text: string;
    readonly attachments: readonly StoredAttachment[];
    readonly sentAt: string;
    /** When the recipient's acknowledged receive returned it. `null` = unread. */
    readonly readAt: string | null;
    /** The host's last repeated handoff refusal while this mail waits; cleared when it is acknowledged. */
    readonly deliveryRefusal?: { readonly attempts: number; readonly reason: string; readonly at: string };
    /** Genie-generated status, not an agent-authored reply or a grant of conversation-opening permission. */
    readonly automaticReply?: { readonly kind: 'paused'; readonly inReplyTo: string };
    /**
     * An APP sent it (genie#1345, core/app-inbox.ts): the site, process or script key, as Genie decided from its
     * credential, and what it reported beside the text. Absent on every message a person or an agent sent — and only
     * ever present with a `from` that is that app's own id (`send` holds both directions).
     */
    readonly app?: AppMessageMeta;
    /** What its sender named it (`SendInput.key`): stored once. */
    readonly key?: string;
    /**
     * MAIL ANOTHER WORKSTATION SENT HERE (P9): the station it came from (Tynn's workstation id, from the grant), its name
     * then, and its id there. A repeat of the same origin is stored once. `receiptSent`: the read was told back to it.
     * `person`: ANOTHER PERSON'S agent sent it over a share link (Tynn #1268); `station` is then who (`guest-<hash>`) and
     * `stationName` their name. Mail to or from a person is never the cross-station queue's: nothing dials for it.
     */
    readonly origin?: { readonly station: string; readonly stationName: string; readonly id: string; readonly receiptSent?: true; readonly person?: true };
    /**
     * MAIL THIS HOST SENT TO ANOTHER WORKSTATION (P9): `queued` until that station took it (`delivered`) or refused it in
     * its own words (`refused`). The queue is this field, so it survives a restart.
     */
    readonly outbound?: OutboundState;
    /** Its sender waited for an answer, and was told that none comes (core/agent-waits.ts, Tynn #1377): once for each mail. */
    readonly waitTold?: true;
}

/** `stationName`: the station's name when it was sent, how the person reads the recipient (absent on older mail). */
export type OutboundState =
    | { readonly station: string; readonly stationName?: string; readonly person?: true; readonly state: 'queued'; readonly attempts: number; readonly reason?: string }
    | { readonly station: string; readonly stationName?: string; readonly person?: true; readonly state: 'delivered'; readonly attempts: number; readonly deliveredAt: string }
    | { readonly station: string; readonly stationName?: string; readonly person?: true; readonly state: 'refused'; readonly attempts: number; readonly reason: string };

/**
 * HOW MUCH MAIL ONE OTHER STATION MAY HAND THIS HOST (the review of #2180, finding 3): per minute and per day, counted as
 * it arrives (a repeat is not counted, nor is a refusal). Past either, the arrival is refused, not definitely: the sender
 * keeps it and tries again later.
 */
export interface StationArrivalLimits { readonly perMinute: number; readonly perDay: number }
export const STATION_ARRIVAL_LIMITS: StationArrivalLimits = { perMinute: 120, perDay: 5_000 };

export interface StationArrival {
    readonly station: string;
    readonly stationName: string;
    /** Another person's agent, over a share link (Tynn #1268): `station` is who. */
    readonly person?: true;
    /** The message's id on the sending station. */
    readonly id: string;
    readonly from: Participant;
    readonly to: Participant;
    readonly text: string;
    readonly sentAt: string;
}

type DeletedKey = Pick<InboxMessage, 'id' | 'seq' | 'sentAt'> & { readonly key: string };
const DELETED_KEYS_KEPT = 2_000;

interface MailFile {
    messages: InboxMessage[];
    /** participant → seq of the last acknowledged message. */
    cursors: Record<string, number>;
    /**
     * The highest seq ever given, kept when a thread is deleted (`deleteThread`): a seq is never given twice, so a cursor or
     * a told batch that reached a deleted message never swallows the next one. Absent = the newest message's seq.
     */
    lastSeq?: number;
    /**
     * Named mail (`SendInput.key`) whose thread was deleted, the newest {@link DELETED_KEYS_KEPT} (Tynn #1199): its sender may
     * send it again, and what the person deleted must not come back. Which mail it was, and nothing of what it said.
     */
    deletedKeys?: DeletedKey[];
    /** Genie 1's history import (core/v1-inbox.ts), once it ran — `sawV1: false` is a blind boot, provisional. */
    v1Import?: V1InboxImportRecord;
}

export interface V1InboxImportRecord {
    readonly at: string;
    readonly sawV1: boolean;
    readonly imported: number;
    /** Planned v1 messages whose id was already here — left exactly as they were. */
    readonly kept: number;
    /** What was not imported, or not imported whole, with why. Counts and ids — never message text. */
    readonly notes: readonly string[];
}

export type V1InboxImportResult = { imported: number; kept: number; alreadyDone?: true; noV1?: true };

export interface SendInput {
    readonly from: Participant;
    readonly to: Participant;
    readonly text: string;
    /** Paths, read and copied at send time; the paths themselves are never stored. */
    readonly attachments?: readonly string[];
    /**
     * The sending AGENT's workspace root (genie#1347): every attachment must resolve inside it, after links, and a
     * relative path is relative to it. Required whenever an agent attaches anything — the store refuses rather than
     * read an agent's path unconfined. Only the PERSON's own picks (the host's file picker, a phone upload) go without.
     */
    readonly workspaceRoot?: string;
    /**
     * BYTES the person uploaded from a device that is not this host (genie#1354): stored under their given base name, read
     * from no path. Genie 1's `storeInlineAttachments` (main/agentinbox/attachments.ts, v0.7.0-beta.342). The same rules
     * as a path's: no executable, the same caps, counted together with any paths.
     */
    readonly files?: readonly { readonly name: string; readonly bytes: Uint8Array }[];
    /** An app's facts (genie#1345). Required exactly when `from` is an app id, and it must be that app's. */
    readonly app?: AppMessageMeta;
    /** Names this mail: a second send with it stores nothing and answers the first (Tynn #866: a council's mail after a restart). */
    readonly key?: string;
    /** To another workstation (P9): kept as queued for it until it is settled. Never with attachments (P9.6). */
    readonly outbound?: { readonly station: string; readonly stationName?: string; readonly person?: true };
}

/** What a refusal at each end tells the agent will happen instead. */
const SEND_REFUSED = 'only files inside it can be attached, and nothing was sent';

// A station id is [A-Za-z0-9._-] (core/cross-station.ts), so `|` after it cannot be part of it.
const originKey = (station: string, id: string): string => `${station}|${id}`;
const stationOf = (o: OutboundState): { station: string; stationName?: string; person?: true } => ({ station: o.station, ...(o.stationName ? { stationName: o.stationName } : {}), ...(o.person ? { person: true as const } : {}) });
const SAVE_REFUSED = 'a received file can only be saved inside it, and nothing was written';

export interface ReceiveInput {
    readonly participant: Participant;
    /** Page from here instead of the committed cursor. Lower than committed = rewind. */
    readonly cursor?: number;
    /** Default true. `false` fetches without committing — the mail stays unread. */
    readonly acknowledge?: boolean;
    readonly limit?: number;
    readonly wait?: boolean;
    readonly timeoutMs?: number;
    /** The MCP call this receive answers (genie#1360): when it aborts, the wait ends and nothing is acknowledged. */
    readonly signal?: AbortSignal | undefined;
}

export interface ReceivePage {
    readonly messages: readonly InboxMessage[];
    /** The committed cursor after this call. */
    readonly cursor: number;
}

export interface Receipt {
    readonly message: InboxMessage;
    readonly readAt: string | null;
}

const DEFAULT_WAIT_MS = 4 * 60_000;
const MAX_WAIT_MS = 10 * 60_000;

interface Waiter {
    participant: Participant;
    wake: () => void;
}

export class InboxStore {
    readonly #dir: string;
    #mail: MailFile;
    readonly #waiters = new Set<Waiter>();
    readonly #sendListeners = new Set<(to: Participant, message: InboxMessage) => void>();
    readonly #readListeners = new Set<(reader: Participant, ids?: readonly string[]) => void>();
    readonly #now: () => string;
    readonly #sessionOf: InboxSessionProbe;
    #visible: ((message: InboxMessage) => boolean) | null = null;
    #visibilityVersion: (() => unknown) | undefined;
    #viewVersion: unknown;
    #viewSource: readonly InboxMessage[] | null = null;
    #viewLength = -1;

    /** Host-owned view policy. Hidden mail stays stored and unacknowledged. */
    setVisibility(test: (message: InboxMessage) => boolean, version?: () => unknown): void {
        this.#visible = test;
        this.#visibilityVersion = version;
        this.#viewSource = null;
    }
    #view: readonly InboxMessage[] = [];

    #viewMessages(): readonly InboxMessage[] {
        if (!this.#visible) return this.#mail.messages;
        const version = this.#visibilityVersion?.();
        if (this.#visibilityVersion && this.#viewSource === this.#mail.messages && this.#viewLength === this.#mail.messages.length && this.#viewVersion === version) return this.#view;
        const next = this.#mail.messages.filter(this.#visible);
        if (next.length !== this.#view.length || next.some((m, i) => m !== this.#view[i])) this.#view = next;
        this.#viewSource = this.#mail.messages;
        this.#viewLength = this.#mail.messages.length;
        this.#viewVersion = version;
        return this.#view;
    }

    private constructor(dir: string, mail: MailFile, now: () => string, sessionOf: InboxSessionProbe) {
        this.#dir = dir;
        this.#mail = mail;
        this.#now = now;
        this.#sessionOf = sessionOf;
    }

    static async open(userData: string, now: () => string = () => new Date().toISOString(), sessionOf: InboxSessionProbe = () => null): Promise<InboxStore> {
        const dir = join(runtimeDir(userData), 'inbox');
        const mail = await readJson<MailFile>(join(dir, 'mail.json'), { messages: [], cursors: {} });
        return new InboxStore(dir, mail, now, sessionOf);
    }

    get mailFile(): string {
        return join(this.#dir, 'mail.json');
    }

    get attachmentsDir(): string {
        return join(this.#dir, 'attachments');
    }

    /** A message landed for `to` — the event the reminder wiring keys on, so nothing polls. */
    onSend(listener: (to: Participant, message: InboxMessage) => void): () => void {
        this.#sendListeners.add(listener);
        return () => { this.#sendListeners.delete(listener); };
    }

    /** A receive acknowledged mail — `reader` read it. What a sender's read receipts change on (nothing polls). */
    onRead(listener: (reader: Participant, ids?: readonly string[]) => void): () => void {
        this.#readListeners.add(listener);
        return () => { this.#readListeners.delete(listener); };
    }

    /** Mail to or from `participant`, oldest first, the newest `limit` — a conversation's raw material. */
    involving(participant: Participant, limit = 200): readonly InboxMessage[] {
        // READ ONCE PER CHANGE (genie#1200): the estate snapshot asks for every agent's mail twenty times a second while
        // agents work; filtering the whole mailbox each time cost main agents × messages per snapshot. Every change to
        // the mail either grows the array (send) or replaces it (read, delete, import), so array + length says "unchanged".
        return this.#involving.read(this.#viewMessages(), participant, limit);
    }
    readonly #involving = new InvolvingCache<InboxMessage>();

    /** Every message, oldest first — what the AgentInbox flyout's threads are read from (core/inbox-threads.ts). */
    all(): InboxMessage[] {
        return [...this.#viewMessages()];
    }

    /**
     * An attachment's name and bytes for THE PERSON, whichever thread it is in (Genie 1's flyout downloads from any thread,
     * agent-to-agent included: `broker.attachmentFor` lets the human through). The person owns this workstation and
     * already reads every thread; an agent's access stays `attachmentBytes`, party-checked.
     */
    async attachmentForPerson(attachmentId: string): Promise<{ name: string; bytes: Buffer }> {
        for (const message of this.#mail.messages) {
            if (this.#visible?.(message) === false) continue;
            const attachment = message.attachments.find((a) => a.id === attachmentId);
            if (attachment) return { name: attachment.name, bytes: await readFile(join(this.attachmentsDir, attachment.sha256)) };
        }
        throw new Error(`no attachment ${attachmentId}`);
    }

    /**
     * Delete the thread between `a` and `b` (Genie 1's Delete thread): its messages go; cursors are positions and stay, so
     * nobody's unread count moves for mail in other threads. Blobs are content-addressed and may be shared, so they stay.
     * Returns how many messages went.
     */
    async deleteThread(a: Participant, b: Participant): Promise<number> {
        const before = this.#mail.messages.length;
        const removed: InboxMessage[] = [];
        this.#mail.lastSeq = Math.max(this.#mail.lastSeq ?? 0, this.#mail.messages.at(-1)?.seq ?? 0);
        this.#mail.messages = this.#mail.messages.filter((m) => {
            const gone = (m.from === a && m.to === b) || (m.from === b && m.to === a);
            if (gone) removed.push(m);
            return !gone;
        });
        const named = removed.flatMap(({ key, id, seq, sentAt }): DeletedKey[] => (key === undefined ? [] : [{ key, id, seq, sentAt }]));
        if (named.length > 0) this.#mail.deletedKeys = [...(this.#mail.deletedKeys ?? []), ...named].slice(-DELETED_KEYS_KEPT);
        const gone = before - this.#mail.messages.length;
        if (gone > 0) {
            await this.#flush(removed);
            for (const l of this.#readListeners) l(a, []);
        }
        return gone;
    }

    /** Whether `from` authored mail to `to`; generated status is not consent to open a conversation. Durable across restarts. */
    hasWritten(from: Participant, to: Participant): boolean {
        return hasWrittenIn(this.#mail, from, to);
    }

    async send(input: SendInput): Promise<InboxMessage & { readonly pauseNotice?: string }> {
        // AN APP'S IDENTITY, BOTH WAYS (genie#1345): only the app door sends as an app — with the facts of the very app
        // its `from` names — and nothing sends app facts under anyone else's `from`. An app attaches nothing: attachments
        // are PATHS this store reads, which would let an app make Genie read any file. Nobody writes TO an app.
        const appFrom = readAppSender(input.from);
        if (appFrom !== null || input.app !== undefined) {
            if (appFrom === null || input.app === undefined || appSenderId(input.app.source) !== input.from) {
                throw new Error('an app message must come from that app’s own id, with its facts; nothing was sent');
            }
            if ((input.attachments ?? []).length > 0 || (input.files ?? []).length > 0) throw new Error('an app cannot attach files; nothing was sent');
        }
        if (input.outbound && ((input.attachments ?? []).length > 0 || (input.files ?? []).length > 0)) throw new Error('a file does not travel between workstations yet; nothing was sent');
        if (isAppSender(input.to)) throw new Error('nobody can write to an app: apps cannot be replied to; nothing was sent');
        // Everything that can refuse happens BEFORE anything is written: one bad path and the
        // message is not delivered, no blob lands, and the caller is told which path.
        const attachments = await this.#stageAttachments(input.from, input.attachments ?? [], input.workspaceRoot, input.files ?? []);
        const already = input.key === undefined ? undefined : this.#mail.messages.find((m) => m.key === input.key);
        if (already) return already;
        const deleted = input.key === undefined ? undefined : this.#mail.deletedKeys?.find((d) => d.key === input.key);
        if (deleted) return { ...deleted, from: input.from, to: input.to, text: input.text, attachments: [], readAt: null, ...(input.app ? { app: input.app } : {}) };
        const seq = Math.max(this.#mail.lastSeq ?? 0, this.#mail.messages.at(-1)?.seq ?? 0) + 1;
        const message: InboxMessage = {
            seq,
            id: `msg_${randomUUID()}`,
            from: input.from,
            to: input.to,
            text: input.text,
            attachments,
            sentAt: this.#now(),
            readAt: null,
            ...(input.app ? { app: input.app } : {}),
            ...(input.key === undefined ? {} : { key: input.key }),
            ...(input.outbound ? { outbound: { station: input.outbound.station, ...(input.outbound.stationName ? { stationName: input.outbound.stationName } : {}), ...(input.outbound.person ? { person: true as const } : {}), state: 'queued' as const, attempts: 0 } } : {}),
        };
        const arrivals: InboxMessage[] = [message];
        const fromAgent = asAgentId(input.from);
        const toAgent = asAgentId(input.to);
        let pauseNotice: string | null = null;
        if (fromAgent && toAgent && fromAgent !== toAgent) {
            try { pauseNotice = pausedAgentReply(this.#sessionOf(toAgent)); } catch {
                // Unknown availability must not refuse ordinary mail or invent a pause.
            }
        }
        if (pauseNotice !== null) {
            arrivals.push({
                seq: seq + 1, id: `msg_${randomUUID()}`, from: input.to, to: input.from,
                text: pauseNotice, attachments: [], sentAt: message.sentAt, readAt: null,
                automaticReply: { kind: 'paused', inReplyTo: message.id },
            });
        }
        // One durable write before either arrival is announced. No recursive send: two paused agents cannot loop.
        this.#mail.lastSeq = arrivals.at(-1)!.seq;
        this.#mail.messages.push(...arrivals);
        try {
            await this.#flush(arrivals);
        } catch (error) {
            // Mail with a key is sent again by its sender: what was not kept must not pass for already sent.
            if (input.key !== undefined) this.#mail.messages.splice(0, this.#mail.messages.length, ...this.#mail.messages.filter((m) => !arrivals.includes(m)));
            throw error;
        }

        for (const arrival of arrivals) {
            for (const w of [...this.#waiters]) {
                if (w.participant === arrival.to) w.wake();
            }
            for (const l of this.#sendListeners) l(arrival.to, arrival);
        }
        return pauseNotice === null ? message : { ...message, pauseNotice };
    }

    /**
     * Mail another workstation sent (P9), stored for its recipient as any mail is: the same wake, the same reads. The
     * origin is the station's id and its message id there; a repeat of the same origin is the message already here.
     */
    async receiveFromStation(input: StationArrival, limits: StationArrivalLimits = STATION_ARRIVAL_LIMITS): Promise<{ message: InboxMessage; repeat: boolean }> {
        // BY AN INDEX of origins (the review of #2180, finding 3), not a scan of the mailbox per arrival; it keeps an origin
        // whose thread was deleted since, so a repeat of it is still a repeat.
        const origins = this.#originIndex();
        const key = originKey(input.station, input.id);
        const known = origins.get(key);
        if (known) return { message: known, repeat: true };
        const at = Date.parse(this.#now());
        const seen = (this.#arrivals.get(input.station) ?? []).filter((t) => at - t < 86_400_000);
        if (seen.length >= limits.perDay || seen.filter((t) => at - t < 60_000).length >= limits.perMinute) {
            this.#arrivals.set(input.station, seen);
            throw new Error(`too much mail from ${input.person ? 'you' : 'that workstation'} for now: it is taken again in a while`);
        }
        const seq = Math.max(this.#mail.lastSeq ?? 0, this.#mail.messages.at(-1)?.seq ?? 0) + 1;
        const message: InboxMessage = {
            seq, id: `msg_${randomUUID()}`, from: input.from, to: input.to, text: input.text, attachments: [],
            sentAt: input.sentAt, readAt: null, origin: { station: input.station, stationName: input.stationName, id: input.id, ...(input.person ? { person: true as const } : {}) },
        };
        this.#mail.lastSeq = seq;
        this.#mail.messages.push(message);
        origins.set(key, message);
        this.#arrivals.set(input.station, [...seen, at]);
        await this.#flush([message]);
        for (const w of [...this.#waiters]) if (w.participant === message.to) w.wake();
        for (const l of this.#sendListeners) l(message.to, message);
        return { message, repeat: false };
    }

    /** Every origin another station's mail came from, built once from the mailbox and kept as mail arrives. */
    #originIndex(): Map<string, InboxMessage> {
        if (this.#origins) return this.#origins;
        const index = new Map<string, InboxMessage>();
        for (const m of this.#mail.messages) if (m.origin) index.set(originKey(m.origin.station, m.origin.id), m);
        this.#origins = index;
        return index;
    }
    #origins: Map<string, InboxMessage> | null = null;
    /** When each station's mail arrived, in this process: its caps (STATION_ARRIVAL_LIMITS). */
    readonly #arrivals = new Map<string, number[]>();

    /** What waits for `station` (P9), oldest first; every station's when none is named. */
    outboundFor(station?: string): InboxMessage[] {
        return this.#mail.messages.filter((m) => m.outbound?.state === 'queued' && m.outbound.person !== true && (station === undefined || m.outbound.station === station));
    }

    /** What is on its way to another person's agents (Tynn #1268): theirs goes once, over a connection that is there. */
    outboundToPeople(): InboxMessage[] {
        return this.#mail.messages.filter((m) => m.outbound?.state === 'queued' && m.outbound.person === true);
    }

    /** One more try that did not reach the station: counted, with why. The mail stays queued. */
    async outboundTried(id: string, reason: string): Promise<void> {
        await this.#patch((m) => m.id === id && m.outbound?.state === 'queued', (m) => ({ ...m, outbound: { ...stationOf(m.outbound!), state: 'queued', attempts: m.outbound!.attempts + 1, reason } }));
    }

    /** The station took it, or refused it in its words: it leaves the queue. */
    async settleOutbound(id: string, outcome: { state: 'delivered' } | { state: 'refused'; reason: string }): Promise<void> {
        await this.#patch((m) => m.id === id && m.outbound?.state === 'queued', (m) => {
            const was = m.outbound!;
            const outbound: OutboundState = outcome.state === 'delivered'
                ? { ...stationOf(was), state: 'delivered', attempts: was.attempts + 1, deliveredAt: this.#now() }
                : { ...stationOf(was), state: 'refused', attempts: was.attempts + 1, reason: outcome.reason.slice(0, 2_000) };
            return { ...m, outbound };
        });
    }

    /** That station's recipient read these (P9): this host's own mail TO that station gets its receipt. How many changed. */
    async peerRead(station: string, ids: readonly string[], readAt: string): Promise<number> {
        const wanted = new Set(ids);
        const changed = await this.#patch((m) => wanted.has(m.id) && m.readAt === null && m.outbound !== undefined && m.outbound.station === station, (m) => ({ ...m, readAt }));
        if (changed.length > 0) for (const l of this.#readListeners) l(changed[0]!.to, changed.map((m) => m.id));
        return changed.length;
    }

    /** Reads owed back to `station` (P9): its mail read here, by its ORIGIN id, not yet told. */
    receiptsOwed(station: string): Array<{ id: string; readAt: string }> {
        return this.#mail.messages
            .filter((m) => m.origin?.station === station && m.readAt !== null && m.origin.receiptSent !== true)
            .map((m) => ({ id: m.origin!.id, readAt: m.readAt! }));
    }

    /** Which stations are owed reads now. */
    stationsOwedReceipts(): string[] {
        return [...new Set(this.#mail.messages.filter((m) => m.origin !== undefined && m.origin.person !== true && m.readAt !== null && m.origin.receiptSent !== true).map((m) => m.origin!.station))];
    }

    async markReceiptsSent(station: string, originIds: readonly string[]): Promise<void> {
        const sent = new Set(originIds);
        await this.#patch((m) => m.origin?.station === station && sent.has(m.origin.id) && m.origin.receiptSent !== true, (m) => ({ ...m, origin: { ...m.origin!, receiptSent: true } }));
    }

    /** Replace the messages `match` picks with `next` of each, in one durable write. Returns what changed. */
    async #patch(match: (m: InboxMessage) => boolean, next: (m: InboxMessage) => InboxMessage): Promise<InboxMessage[]> {
        const changed: InboxMessage[] = [];
        this.#mail.messages = this.#mail.messages.map((m) => {
            if (!match(m)) return m;
            const n = next(m);
            changed.push(n);
            return n;
        });
        if (changed.length > 0) await this.#flush(changed);
        return changed;
    }

    /** All mail as it is stored, for who waits for whom (Tynn #1377): what a workspace asleep hides counts too. Read-only. */
    get stored(): readonly InboxMessage[] { return this.#mail.messages; }

    async markWaitTold(id: string): Promise<void> {
        await this.#patch((m) => m.id === id && m.waitTold !== true, (m) => ({ ...m, waitTold: true }));
    }

    async receive(input: ReceiveInput): Promise<ReceivePage> {
        const participant = input.participant;
        const from = input.cursor ?? this.#cursorOf(participant);
        let page = this.#after(participant, from, input.limit, input.cursor === undefined);

        if (page.length === 0 && input.wait && !input.signal?.aborted) {
            await this.#waitFor(participant, Math.min(input.timeoutMs ?? DEFAULT_WAIT_MS, MAX_WAIT_MS), input.signal);
            page = this.#after(participant, from, input.limit, input.cursor === undefined);
        }
        // The caller went away (genie#1360): nobody will read this answer, so nothing is marked read — the mail waits
        // for the next receive instead of being lost to a closed connection.
        if (input.signal?.aborted) return { messages: [], cursor: this.#cursorOf(participant) };

        if (page.length > 0 && input.acknowledge !== false) {
            const last = page.at(-1)!.seq;
            const readAt = this.#now();
            const deferred = this.#visible && this.#mail.messages.find((m) => m.to === participant && m.readAt === null && m.seq > from && m.seq <= last && !this.#visible!(m));
            this.#mail.cursors[participant] = deferred ? deferred.seq - 1 : last;
            // WHICH messages this receive read (genie#1209): the Dashboard marks each one's signal read.
            const read: string[] = [];
            const changed: InboxMessage[] = [];
            const returned = new Set(page.map((m) => m.id));
            this.#mail.messages = this.#mail.messages.map((m) => {
                if (!returned.has(m.id) || m.readAt !== null) return m;
                read.push(m.id);
                const { deliveryRefusal: _refusal, ...message } = m;
                const next = { ...message, readAt };
                changed.push(next);
                return next;
            });
            await this.#flush(changed);
            page = page.map((m) => this.#mail.messages.find((x) => x.seq === m.seq)!);
            for (const l of this.#readListeners) l(participant, read);
        }

        return { messages: page, cursor: this.#cursorOf(participant) };
    }

    /** A provider accepted these message IDs. Never skip unread mail or acknowledge a later arrival. */
    async markDelivered(participant: Participant, ids: readonly string[]): Promise<void> {
        const captured = new Set(ids);
        const pending = this.unread(participant);
        let count = 0;
        while (count < pending.length && captured.has(pending[count]!.id)) count += 1;
        if (pending.slice(count).some((m) => captured.has(m.id))) {
            throw new Error('the delivered batch is not the next pending mail; no receipt was changed');
        }
        // Idempotent when a receive or an earlier acknowledgement already read these IDs.
        if (count > 0) await this.receive({ participant, limit: count });
    }

    /** Persist a repeated refusal only on captured mail that still waits for this participant. No cursor moves. */
    async recordDeliveryRefusal(participant: Participant, ids: readonly string[], refusal: { readonly attempts: number; readonly reason: string }): Promise<void> {
        if (!Number.isSafeInteger(refusal.attempts) || refusal.attempts < 5 || typeof refusal.reason !== 'string') {
            throw new Error('a delivery refusal needs a reason and at least five consecutive attempts');
        }
        const captured = new Set(ids);
        const pending = new Set(this.unread(participant).filter((m) => captured.has(m.id)).map((m) => m.id));
        if (pending.size === 0) return;
        const deliveryRefusal = { attempts: refusal.attempts, reason: refusal.reason.slice(0, 2_000), at: this.#now() };
        const changed: InboxMessage[] = [];
        this.#mail.messages = this.#mail.messages.map((m) => {
            if (!pending.has(m.id)) return m;
            const next = { ...m, deliveryRefusal };
            changed.push(next);
            return next;
        });
        await this.#flush(changed);
    }

    /** Mail for `participant` after their committed cursor. The UI's reminder count. */
    unreadCount(participant: Participant): number {
        return this.unread(participant).length;
    }

    /**
     * The unread mail itself, WITHOUT committing anything — what the Deck's unread-dm source and the
     * chat flyout read. Explicit receive or actual provider delivery acknowledges it.
     */
    unread(participant: Participant): InboxMessage[] {
        return this.#visible ? this.#after(participant, this.#cursorOf(participant), undefined, true) : unreadOf(this.#mail, participant);
    }

    /** What `from` sent, newest first, with whether each was read. */
    receipts(from: Participant, limit = 20): Receipt[] {
        return receiptsOf({ ...this.#mail, messages: this.all() }, from, limit);
    }

    /**
     * The bytes of an attachment, for a PARTY to its message. The id alone is not access: a
     * participant who was neither sender nor recipient is refused even with a valid id.
     */
    async attachmentBytes(participant: Participant, attachmentId: string): Promise<Buffer> {
        const { attachment } = this.#attachmentFor(participant, attachmentId);
        return readFile(join(this.attachmentsDir, attachment.sha256));
    }

    /**
     * Write an attachment to `dest`, inside the agent's `workspaceRoot` (genie#1347: relative to it, and refused when it
     * leads out of it, links followed). Refuses an executable name and, without `overwrite`, an existing file. An agent
     * without a root is refused: there is no unconfined save for an agent.
     */
    async saveAttachment(
        participant: Participant,
        attachmentId: string,
        dest: string,
        options: { overwrite?: boolean; workspaceRoot?: string } = {},
    ): Promise<string> {
        const { attachment } = this.#attachmentFor(participant, attachmentId);
        if (participant !== HUMAN && !options.workspaceRoot) {
            throw new Error('an agent saves attachments only inside its own workspace, and none was given; nothing was written');
        }
        const target = options.workspaceRoot ? await confineWrite(options.workspaceRoot, dest, SAVE_REFUSED) : dest;
        if (isExecutableName(basename(target))) {
            throw new Error(`${basename(target)} is a natively executable name and is refused at the receiving end`);
        }
        if (!options.overwrite && (await exists(target))) {
            throw new Error(`${dest} exists; pass overwrite to replace it`);
        }
        await mkdir(dirname(target), { recursive: true });
        // EXCL without overwrite: a file (or link) that appeared since the check is not replaced.
        await copyFile(join(this.attachmentsDir, attachment.sha256), target, options.overwrite ? 0 : fsConstants.COPYFILE_EXCL);
        return target;
    }

    /** Genie 1's history import, if it ran here. */
    v1Import(): V1InboxImportRecord | null {
        return this.#mail.v1Import ?? null;
    }

    /**
     * Bring Genie 1's AgentInbox history in, ONCE (core/v1-inbox.ts has the rules). Recorded in mail.json itself, so
     * a second boot does nothing; a blind boot (`plan` null) is recorded as provisional and a later boot that sees v1
     * still imports. Mail already here is never renumbered, rewritten or re-read: history takes the seqs below it,
     * and only a participant with no cursor yet gets one. An attachment whose bytes v1 no longer has (or whose bytes
     * do not match their hash) is left off its message, noted. One write: the messages, cursors and record land together.
     */
    async importFromV1(plan: V1InboxPlan | null, blob: (sha256: string) => Buffer | null): Promise<V1InboxImportResult> {
        const prior = this.v1Import();
        if (prior?.sawV1) return { imported: 0, kept: 0, alreadyDone: true };
        if (plan === null) {
            if (prior === null) {
                this.#mail = { ...this.#mail, v1Import: { at: this.#now(), sawV1: false, imported: 0, kept: 0, notes: [] } };
                await this.#flush();
            }
            return { imported: 0, kept: 0, noV1: true };
        }
        const notes = [...plan.notes];
        const stored = new Set<string>();
        let missing = 0;
        const mail: Array<V1InboxPlan['mail'][number]> = [];
        for (const m of plan.mail) {
            const attachments: StoredAttachment[] = [];
            for (const a of m.attachments) {
                if (!stored.has(a.sha256)) {
                    const bytes = blob(a.sha256);
                    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== a.sha256) { missing++; continue; }
                    await this.#storeBlob(a.sha256, bytes);
                    stored.add(a.sha256);
                }
                attachments.push(a);
            }
            mail.push({ ...m, attachments });
        }
        if (missing) notes.push(`${missing} attachments left off their messages: Genie 1 no longer has their bytes`);
        const seqs = this.#mail.messages.map((m) => m.seq);
        const done = sequenceV1Mail({ mail, notes: [] }, {
            ids: new Set(this.#mail.messages.map((m) => m.id)),
            cursors: this.#mail.cursors,
            lowestSeq: seqs.length ? Math.min(...seqs) : null,
        }, this.#now());
        notes.push(...done.notes);
        const next: MailFile = {
            // What else the file keeps stays: the highest seq given, and the named mail that was deleted.
            ...this.#mail,
            messages: [...done.messages, ...this.#mail.messages],
            cursors: { ...done.cursors, ...this.#mail.cursors },
            v1Import: { at: this.#now(), sawV1: true, imported: done.messages.length, kept: done.kept, notes },
        };
        // Written first, adopted after: a failed write leaves this process on the mail it had, and the next boot retries.
        await writeJsonAtomic(this.mailFile, next);
        this.#mail = next;
        return { imported: done.messages.length, kept: done.kept };
    }

    #cursorOf(participant: Participant): number {
        return cursorOf(this.#mail, participant);
    }

    #after(participant: Participant, cursor: number, limit?: number, unreadOnly = false): InboxMessage[] {
        if (!this.#visible) return mailAfter(this.#mail, participant, cursor, limit);
        const messages = this.#mail.messages.filter((m) => m.to === participant && m.seq > cursor && (!unreadOnly || m.readAt === null) && this.#visible!(m));
        return limit === undefined ? messages : messages.slice(0, Math.max(limit, 1));
    }

    /** Until mail for `participant`, the timeout, or `signal` aborting — whichever is first. Only this waiter ends. */
    #waitFor(participant: Participant, timeoutMs: number, signal?: AbortSignal): Promise<void> {
        return new Promise((resolve) => {
            const waiter: Waiter = {
                participant,
                wake: () => {
                    clearTimeout(timer);
                    signal?.removeEventListener('abort', waiter.wake);
                    this.#waiters.delete(waiter);
                    resolve();
                },
            };
            const timer = setTimeout(waiter.wake, timeoutMs);
            this.#waiters.add(waiter);
            signal?.addEventListener('abort', waiter.wake, { once: true });
        });
    }

    #attachmentFor(participant: Participant, attachmentId: string): { message: InboxMessage; attachment: StoredAttachment } {
        for (const message of this.#mail.messages) {
            if (this.#visible?.(message) === false) continue;
            const attachment = message.attachments.find((a) => a.id === attachmentId);
            if (!attachment) continue;
            if (message.from !== participant && message.to !== participant) {
                throw new Error(`${participant} is not a party to the message carrying attachment ${attachmentId}`);
            }
            return { message, attachment };
        }
        throw new Error(`no attachment ${attachmentId}`);
    }

    /**
     * Read, check and copy every attachment before the message exists.
     *
     * Sizes are measured off the real files first, so a 25 MB + 1 file is refused before a byte
     * is copied. Then each file is hashed and stored under its hash: identical bytes land once.
     * A path that cannot be read fails the whole send by throwing with that path in the message.
     *
     * An AGENT's paths are confined to its workspace first (genie#1347), every one before any is read: one path
     * outside it fails the send. The bytes are read from the real path; the name is the one the agent gave.
     */
    async #stageAttachments(from: Participant, paths: readonly string[], workspaceRoot: string | undefined, uploaded: NonNullable<SendInput['files']>): Promise<StoredAttachment[]> {
        if (paths.length > 0 && from !== HUMAN && !workspaceRoot) {
            throw new Error('an agent attaches only files inside its own workspace, and none was given; nothing was sent');
        }
        const located: Array<{ given: string; read: string; name: string }> = [];
        for (const p of paths) {
            if (workspaceRoot) {
                const { path, real } = await confineRead(workspaceRoot, p, SEND_REFUSED);
                located.push({ given: p, read: real, name: basename(path) });
            } else {
                located.push({ given: p, read: p, name: basename(p) });
            }
        }
        const sized: Array<{ path: string; name: string; size: number }> = [];
        for (const f of located) {
            let size: number;
            try {
                size = (await stat(f.read)).size;
            } catch (error) {
                throw new Error(`attachment ${f.given} could not be read; nothing was sent (${(error as NodeJS.ErrnoException).code ?? 'unreadable'})`);
            }
            sized.push({ path: f.read, name: f.name, size });
        }
        // Uploaded bytes: the client chose the name, so only its last segment survives (either separator).
        const inline = uploaded.map((f) => ({ name: basename(String(f.name ?? '').replace(/\\/g, '/')) || 'attachment', bytes: Buffer.from(f.bytes) }));
        const refusal = attachmentRefusal([...sized, ...inline.map((f) => ({ name: f.name, size: f.bytes.length }))]);
        if (refusal !== null) throw new Error(refusal);

        const stored: StoredAttachment[] = [];
        const keep = async (name: string, bytes: Buffer): Promise<void> => {
            const sha256 = createHash('sha256').update(bytes).digest('hex');
            await this.#storeBlob(sha256, bytes);
            stored.push({ id: `att_${randomUUID()}`, name, size: bytes.length, sha256 });
        };
        for (const f of sized) {
            const bytes = await readFile(f.path);
            if (bytes.length > ATTACHMENT_LIMITS.perFileBytes) throw new Error(`${f.name} grew past 25 MB while being read`);
            await keep(f.name, bytes);
        }
        for (const f of inline) await keep(f.name, f.bytes);
        return stored;
    }

    async #storeBlob(sha256: string, bytes: Buffer): Promise<void> {
        const target = join(this.attachmentsDir, sha256);
        if (await exists(target)) return;
        await mkdir(this.attachmentsDir, { recursive: true });
        const tmp = `${target}.${randomUUID()}.tmp`;
        await writeFile(tmp, bytes);
        await renameOver(tmp, target);
    }

    async #flush(changed: readonly InboxMessage[] = []): Promise<void> {
        await writeJsonAtomic(this.mailFile, this.#mail);
        for (const l of this.#changeListeners) l();
        if (changed.length > 0) for (const listener of [...this.#messageListeners]) {
            try { listener(changed); } catch { /* A view failing cannot interrupt mail delivery. */ }
        }
    }

    readonly #changeListeners = new Set<() => void>();
    readonly #messageListeners = new Set<(messages: readonly InboxMessage[]) => void>();

    /**
     * Every change that reached the disk (the host split, P3.1): what genie-host sends the window's replica, before the
     * `onSend`/`onRead` of the same change, so a listener there reads the state the event describes.
     */
    onChanged(listener: () => void): () => void {
        this.#changeListeners.add(listener);
        return () => { this.#changeListeners.delete(listener); };
    }

    /** Changed or removed mail, after its durable write: local views refresh only the affected participants. */
    onMessagesChanged(listener: (messages: readonly InboxMessage[]) => void): () => void {
        this.#messageListeners.add(listener);
        return () => { this.#messageListeners.delete(listener); };
    }

    /** The mail as it is: oldest first, and each participant's committed cursor. Read-only: never written through. */
    snapshot(): { readonly messages: readonly InboxMessage[]; readonly cursors: Readonly<Record<string, number>>; readonly filtered?: true } {
        return { messages: this.#viewMessages(), cursors: this.#mail.cursors, ...(this.#visible ? { filtered: true as const } : {}) };
    }
}

async function exists(path: string): Promise<boolean> {
    try {
        await stat(path);
        return true;
    } catch {
        return false;
    }
}
