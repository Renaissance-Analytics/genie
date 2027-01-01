import { appSenderId, appSenderLabel, type AppMessageMeta, type AppSource } from '../core/app-inbox.js';
import { addressedAgent, agentLabel, contactAddress, contactPeer, contactStation, contactWord, ENDED_BY_GAP, endedByGap, passage, readContactStation, type AgentRef, type Contact } from '../core/contacts.js';
import { DefiniteRefusal, NotNow, parseStationAddress, readPeer } from '../core/cross-station.js';
import type { AgentRecord } from '../core/identity.js';
import { SYSTEM_WORKSPACE, type Participant } from '../core/inbox.js';
import { StationLater, StationRefused, type CrossStationSend, type QueueLimits, type RemotePeer, type StationLink } from './cross-station-host.js';
import type { MailStanding } from './host-registry.js';
import type { InboxMessage, InboxStore, StationArrivalLimits } from './inbox-store.js';

/**
 * AGENT MAIL BETWEEN TWO PEOPLE'S WORKSTATIONS (Tynn #1556): an accepted Knock opens it between two agents, and between no
 * others. The host does both halves, so it goes on with every window closed.
 *
 * - WHO MAY: `passage` (core/contacts.ts), asked for each message by the side that sends and again, by itself, by the side that
 *   receives. Tynn's grant is for the two workstations; which agents is decided here.
 * - AN AGENT IS ITS ID, the one its own Genie gave it: a message carries ids and no name, and each side reads what the other's
 *   agent is called now from what Tynn lists. So a rename changes nothing here, and mail names no workspace to a contact.
 * - A PAUSE keeps nothing: mail is refused while one is known. What was on its way when it came waits until it is over.
 * - AN AGENT THAT IS ONLY AWAY, its workspace hibernated or its entry unreadable, keeps it too, on both sides, until it is back.
 *   It holds up nobody else: what waits for another agent there goes on, and so does what was read here.
 * - A GAP OF ANY KIND keeps it and tries again. Tynn ends a connection after twelve hours of one; that, like a cut, settles what
 *   waits, and its sender is told. Back from a gap this host takes nothing before Tynn has said how things are now.
 * - What the other side writes is another person's: marked so in the inbox (`person`), and its refusals are said in this
 *   Genie's own words.
 */
export interface ContactMailPorts {
    readonly inbox: InboxStore;
    /** Whether an agent here can send and get mail, is away for now, or is gone for good. */
    readonly agent: (id: string) => MailStanding;
    /** Why this agent cannot take mail right now, in words; null = it can. */
    readonly cannotReceive?: (agentId: string) => string | null;
    readonly contacts: { known(): boolean; /** What it holds is from now, not from before a gap. */ fresh(): boolean; contacts(): readonly Contact[]; /** True: Tynn answered, and was asked after this call. */ refresh(): Promise<boolean> };
    /** A link to that contact's workstation; throws, in words, when there is none now. */
    readonly link: (contact: Contact) => Promise<StationLink>;
    readonly schedule: (ms: number, fn: () => void) => () => void;
    readonly log: (line: string) => void;
    readonly now?: () => number;
    /** How long a send waits before it says "queued"; default 8 s. */
    readonly sendWaitMs?: number;
}

/** What one contact may hand this host, as a share link's guest may. */
export const CONTACT_ARRIVAL_LIMITS: StationArrivalLimits = { perMinute: 30, perDay: 500 };
const QUEUE: QueueLimits = { count: 100, bytes: 4 * 1024 * 1024, maxAgeMs: 7 * 86_400_000 };
const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 300_000] as const;
const RECEIPT_DELAY_MS = 3_000;
const SEND_WAIT_MS = 8_000;
/** Refused mail makes this host ask Tynn whether it missed a yes, but not more often than this. */
const ASK_AGAIN_MS = 10_000;
const MAX_TEXT = 256 * 1024;
const ID = /^[A-Za-z0-9._-]{1,100}$/;

const NOT_CONNECTED = 'These two agents are not connected. Knock first.';
/** Which of a contact's agents a message is to. */
const agentIn = (participant: string): AgentRef | null => {
    const p = readPeer(participant);
    return p === null ? null : { id: p.name };
};
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class ContactMail {
    readonly #p: ContactMailPorts;
    readonly #busy = new Map<string, Promise<void>>();
    readonly #again = new Set<string>();
    readonly #tries = new Map<string, number>();
    readonly #timers = new Map<string, () => void>();
    /** Where the next try is only for these agents there, which did not take their mail: the workstation itself answered. */
    readonly #held = new Map<string, ReadonlySet<string>>();
    readonly #heldTries = new Map<string, number>();
    /** How the senders of what waits stood when that was last looked at. */
    readonly #stood = new Map<string, string>();
    readonly #receiptTimers = new Map<string, () => void>();
    readonly #asked = new Map<string, number>();
    /** The agents here that were away when a contact's mail came, by relationship: its Genie is told once when one is back. */
    readonly #turnedAway = new Map<string, Set<string>>();
    readonly #telling = new Set<Promise<void>>();
    /** When a contact's Genie last said that what waits for it can come. */
    readonly #toldAt = new Map<string, number>();
    #off: Array<() => void> = [];
    #running = false;

    constructor(ports: ContactMailPorts) {
        this.#p = ports;
    }

    start(): void {
        if (this.#running) return;
        this.#running = true;
        this.#off = [this.#p.inbox.onRead(() => this.#owe()), this.#p.inbox.onOpen((open) => { if (open) this.changed(); })];
        this.changed();
    }

    stop(): void {
        this.#running = false;
        for (const off of this.#off.splice(0)) off();
        for (const cancel of [...this.#timers.values(), ...this.#receiptTimers.values()]) cancel();
        this.#timers.clear();
        this.#receiptTimers.clear();
    }

    /** Once nothing is being delivered. */
    async idle(): Promise<void> {
        while (this.#busy.size + this.#telling.size > 0) await Promise.allSettled([...this.#busy.values(), ...this.#telling]);
    }

    /** Tynn said something new about the contacts: what waits is looked at again now, and what cannot go any more is settled. */
    changed(): void {
        if (!this.#running) return;
        this.#sayBack();
        const waiting = new Set(this.#p.inbox.outboundToContacts().map((m) => m.outbound!.station));
        for (const c of this.#p.contacts.contacts()) if (this.#p.inbox.receiptsOwed(contactStation(c.id)).length > 0) waiting.add(contactStation(c.id));
        for (const station of waiting) void this.#flush(station);
    }

    /** Something was written about the agents here: only where one whose mail waits stands otherwise than before is it looked at now. */
    agentsChanged(): void {
        if (!this.#running) return;
        this.#sayBack();
        const moved = new Set(this.#p.inbox.outboundToContacts().filter((m) => this.#stood.get(m.from) !== this.#standing(m.from)).map((m) => m.outbound!.station));
        for (const station of moved) void this.#flush(station);
    }

    #standing(id: string): string {
        const { at, record } = this.#p.agent(id);
        return `${at}${record === null ? ' unknown' : ''}`;
    }

    #canTake(id: string): boolean {
        return this.#p.agent(id).at === 'here' && (this.#p.cannotReceive?.(id) ?? null) === null;
    }

    /** An agent that a contact's mail was turned away for is back: that Genie need not wait for its next try. Said once; else the try does it. */
    #sayBack(): void {
        for (const [relationship, agents] of [...this.#turnedAway]) {
            if (![...agents].some((id) => this.#canTake(id))) continue;
            this.#turnedAway.delete(relationship);
            const contact = this.#p.contacts.contacts().find((c) => c.id === relationship && c.stands);
            if (contact === undefined) continue;
            const said = (async () => {
                const link = await this.#p.link(contact);
                try { await link.call('xstation.read', { reads: [] }); } finally { link.close(); }
            })().catch((error: unknown) => this.#p.log(`contact mail: ${contactStation(relationship)} could not be told that an agent is back: ${words(error)}`)).finally(() => { this.#telling.delete(said); });
            this.#telling.add(said);
        }
    }

    /** That Genie was reached, and speaks: what its last try left waiting goes now, but not at every word of it. */
    #heardFrom(station: string): void {
        const at = this.#now();
        if (!this.#timers.has(station) || at - (this.#toldAt.get(station) ?? -Infinity) < ASK_AGAIN_MS) return;
        this.#toldAt.set(station, at);
        void this.#flush(station);
    }

    // ---- sending ------------------------------------------------------------------------------------------------------

    /** The contacts' agents, for `agentinbox list`. Tynn named them; nobody is dialled. */
    peers(caller: AgentRecord): RemotePeer[] {
        const contacts = this.#p.contacts.contacts();
        return contacts.filter((c) => c.stands).flatMap((c) => {
            const station = contactWord(c, contacts);
            return c.theirs.map((t) => {
                const address = contactAddress(c, t, contacts);
                return { address, name: t.name, workspace: address.split('@')[1]!, station, reachable: passage(c, caller, t) === 'open' };
            });
        });
    }

    /** `agentinbox send` to a contact's agent. `null`: `to` is not one. */
    async send(caller: AgentRecord, to: string, text: string): Promise<CrossStationSend | null> {
        const contacts = this.#p.contacts.contacts();
        const peer = readPeer(to);
        const parsed = peer ?? parseStationAddress(to);
        if (parsed === null) return null;
        const id = readContactStation(parsed.station);
        const contact = contacts.find((c) => c.id === id || (peer === null && contactWord(c, contacts) === parsed.station.toLowerCase()));
        const no = (reason: string): CrossStationSend => ({ ok: false, reason: `${reason} Nothing was sent.` });
        if (contact === undefined) {
            if (id === null) return null;
            return no(this.#p.contacts.known() ? 'That contact is no longer there.' : 'Tynn has not said yet who your contacts are. Try again in a moment.');
        }
        const theirs = addressedAgent(contact, parsed.name, parsed.workspace, contacts);
        if (theirs === null) return no(`No agent of ${contact.person} that you can see has that address; "agentinbox list" names them as they are called now. A person here has to Knock before you can write to one.`);
        const address = contactAddress(contact, theirs, contacts);
        const way = passage(contact, caller, theirs);
        if (way === 'paused') return no(`The connection with ${address} is paused.`);
        if (way === 'closed' && endedByGap(contact, caller, theirs)) return no(`${ENDED_BY_GAP} A person here has to Knock again.`);
        if (way === 'closed') return no(`${address} is another person’s agent, and you are not connected with it. A person here has to Knock first.`);
        if (text === '' || text.length > MAX_TEXT) return no('That text is empty or too long.');
        const station = contactStation(contact.id);
        const waiting = this.#p.inbox.outboundToContacts(station);
        if (waiting.length >= QUEUE.count || waiting.reduce((n, m) => n + Buffer.byteLength(m.text), Buffer.byteLength(text)) > QUEUE.bytes) {
            return no(`${waiting.length} messages already wait for ${contact.person}, as many as Genie keeps for one contact.`);
        }
        const message = await this.#p.inbox.send({ from: caller.id, to: contactPeer(station, theirs), text, outbound: { station, stationName: contact.person, person: true, agentName: agentLabel(theirs) } });
        const queued: CrossStationSend = { ok: true, messageId: message.id, delivered: false, queued: true, note: `${contact.person}’s workstation has not taken it yet; Genie keeps the message and delivers it when it can` };
        this.#stood.set(caller.id, this.#standing(caller.id));
        // That workstation did not answer a moment ago, or that agent did not take its mail: the next try takes this one along.
        if (this.#timers.has(station) && this.#held.get(station)?.has(theirs.id) !== false) return queued;
        const attempt = (async () => {
            await this.#flush(station);
            // A pass that was already running took this one as "again".
            if (this.#p.inbox.outboundToContacts(station).some((m) => m.id === message.id)) await this.#busy.get(station);
        })();
        let cancel: () => void = () => {};
        await Promise.race([attempt, new Promise<void>((resolve) => { const t = setTimeout(resolve, this.#p.sendWaitMs ?? SEND_WAIT_MS); t.unref?.(); cancel = () => clearTimeout(t); })]);
        cancel();
        const now = this.#p.inbox.all().find((m) => m.id === message.id)?.outbound;
        if (now?.state === 'delivered') return { ok: true, messageId: message.id, delivered: true, queued: false };
        return now?.state === 'refused' ? { ok: false, reason: now.reason } : queued;
    }

    #flush(station: string): Promise<void> {
        const running = this.#busy.get(station);
        if (running) {
            this.#again.add(station);
            return running;
        }
        // It tries everything that waits there, so the next try is counted from this one.
        this.#timers.get(station)?.();
        this.#timers.delete(station);
        this.#held.delete(station);
        const run = this.#deliver(station)
            .catch((error: unknown) => { this.#p.log(`contact mail: ${words(error)}`); this.#retryLater(station); })
            .finally(() => {
                this.#busy.delete(station);
                if (this.#again.delete(station)) void this.#flush(station);
            });
        this.#busy.set(station, run);
        return run;
    }

    async #deliver(station: string): Promise<void> {
        if (!this.#running) return;
        const id = readContactStation(station);
        const find = (): Contact | null => this.#p.contacts.contacts().find((c) => c.id === id) ?? null;
        /** Where one message stands now. Until Tynn has said who the contacts are, nothing is over. */
        const stateOf = (m: InboxMessage): 'open' | 'paused' | 'closed' => {
            if (!this.#p.contacts.known()) return 'paused';
            const contact = find();
            const to = agentIn(m.to);
            const from = this.#p.agent(m.from).at;
            const way = contact === null || to === null || from === 'gone' ? 'closed' : passage(contact, { id: m.from }, to);
            // Its sender is away: it goes when that is back.
            return way === 'open' && from === 'away' ? 'paused' : way;
        };
        const cutoff = this.#now() - QUEUE.maxAgeMs;
        for (const m of this.#p.inbox.outboundToContacts(station)) {
            this.#stood.set(m.from, this.#standing(m.from));
            // Nobody could be told now: settled when this Genie can say again who wrote it.
            const from = this.#p.agent(m.from);
            if (from.at === 'away' && from.record === null) continue;
            if (Date.parse(m.sentAt) <= cutoff) await this.#refused(m, 'It waited 7 days and that workstation never took it, so Genie stopped trying.');
            else if (stateOf(m) === 'closed') await this.#refused(m, this.#gapEnded(find(), m) ? ENDED_BY_GAP : 'The connection ended before it was taken.');
        }
        const ready = this.#p.inbox.outboundToContacts(station).filter((m) => stateOf(m) === 'open');
        const contact = find();
        const receipts = contact !== null && contact.stands && contact.paused === null ? this.#p.inbox.receiptsOwed(station) : [];
        // What a pause holds back is looked at again when Tynn says that it is over (`changed`).
        if (contact === null || (ready.length === 0 && receipts.length === 0)) {
            this.#tries.delete(station);
            this.#heldTries.delete(station);
            return;
        }
        /** The agents there that did not take a message in this try: the later ones to the same agent wait behind it. */
        const held = new Set<string>();
        let link: StationLink | null = null;
        try {
            link = await this.#p.link(contact);
            for (const m of ready) {
                const to = agentIn(m.to)!.id;
                // Asked again for each: a pause or a cut may have come since.
                if (held.has(to) || stateOf(m) !== 'open') continue;
                try {
                    await link.call('xstation.deliver', { id: m.id, from: { id: m.from }, to, text: m.text, sentAt: m.sentAt });
                    await this.#p.inbox.settleOutbound(m.id, { state: 'delivered' });
                } catch (error) {
                    if (error instanceof StationLater) {
                        held.add(to);
                        await this.#p.inbox.outboundTried(m.id, 'that agent could not take it');
                        continue;
                    }
                    if (!(error instanceof StationRefused)) throw error;
                    await this.#refused(m, `${contact.person}’s Genie did not take it: the two agents are not connected there.`);
                    void this.#p.contacts.refresh();
                }
            }
            // It may have ended, or been paused, while the mail was handed over: then nothing more is said there.
            const still = find();
            if (receipts.length > 0 && still !== null && still.stands && still.paused === null) {
                await link.call('xstation.read', { reads: receipts });
                await this.#p.inbox.markReceiptsSent(station, receipts.map((r) => r.id));
            }
            this.#tries.delete(station);
            if (held.size > 0) this.#retryLater(station, held);
            else this.#heldTries.delete(station);
        } catch (error) {
            // Our log alone: these may be another Genie's words.
            this.#p.log(`contact mail: ${station} did not take what waits: ${words(error)}`);
            for (const m of this.#p.inbox.outboundToContacts(station)) await this.#p.inbox.outboundTried(m.id, 'it could not be reached');
            this.#retryLater(station);
        } finally {
            link?.close();
        }
    }

    #gapEnded(contact: Contact | null, m: InboxMessage): boolean {
        const to = agentIn(m.to);
        return contact !== null && to !== null && endedByGap(contact, { id: m.from }, to);
    }

    async #refused(m: InboxMessage, reason: string): Promise<void> {
        await this.#p.inbox.settleOutbound(m.id, { state: 'refused', reason });
        const sender = this.#p.agent(m.from).record;
        if (sender === null) return;
        const source: AppSource = { kind: 'genie', id: 'contact-mail', name: 'mail', workspaceId: sender.workspaceId };
        const address = m.outbound?.agentName ?? 'that agent';
        const app: AppMessageMeta = { source, label: appSenderLabel(source, SYSTEM_WORKSPACE), subject: `not delivered to ${address}`, level: 'failure' };
        await this.#p.inbox.send({ from: appSenderId(source), to: m.from, text: `Your message to ${address} was not delivered. ${reason}`, app }).catch((error: unknown) => this.#p.log(`contact mail: the sender could not be told: ${words(error)}`));
    }

    /** `held`: only for these agents there; else the workstation itself was not reached. */
    #retryLater(station: string, held?: ReadonlySet<string>): void {
        if (!this.#running || this.#timers.has(station)) return;
        const tries = held ? this.#heldTries : this.#tries, n = tries.get(station) ?? 0;
        tries.set(station, n + 1);
        if (held) this.#held.set(station, held);
        this.#timers.set(station, this.#p.schedule(RETRY_MS[Math.min(n, RETRY_MS.length - 1)]!, () => { this.#timers.delete(station); void this.#flush(station); }));
    }

    /** Mail of a contact was read here: told a moment from now, with the other reads of that moment. */
    #owe(): void {
        for (const c of this.#p.contacts.contacts()) {
            const station = contactStation(c.id);
            if ((this.#timers.has(station) && !this.#held.has(station)) || this.#receiptTimers.has(station) || this.#p.inbox.receiptsOwed(station).length === 0) continue;
            this.#receiptTimers.set(station, this.#p.schedule(RECEIPT_DELAY_MS, () => { this.#receiptTimers.delete(station); void this.#flush(station); }));
        }
    }

    // ---- receiving ----------------------------------------------------------------------------------------------------

    /** A call of a contact's host. RemoteHost admitted it; `from` is what its grant proved, never what it says. */
    async handle(method: string, arg: unknown, from: { readonly station: string; readonly relationship: string }): Promise<unknown> {
        if (method === 'xstation.deliver') return this.#receive(arg, from);
        if (method === 'xstation.read') {
            const contact = this.#contactOf(from);
            if (contact === null || !contact.stands) throw new DefiniteRefusal('scope', NOT_CONNECTED);
            const reads = (arg as { reads?: unknown } | null)?.reads;
            if (!Array.isArray(reads) || reads.length > 1_000) throw new Error('that is not a list of reads');
            const ids = reads.flatMap((r: unknown) => (typeof (r as { id?: unknown } | null)?.id === 'string' ? [(r as { id: string }).id] : []));
            const changed = await this.#p.inbox.peerRead(contactStation(contact.id), ids, this.#stamp());
            this.#heardFrom(contactStation(contact.id));
            return { changed };
        }
        // Which agents are here is Tynn's to tell a contact, not this call's.
        throw new Error('a contact’s workstation hands over agent mail, and nothing else');
    }

    async #receive(arg: unknown, from: { readonly station: string; readonly relationship: string }): Promise<{ messageId: string }> {
        const a = (arg ?? {}) as Record<string, unknown>;
        const said = (a.from ?? {}) as Record<string, unknown>;
        const { id, to, text } = a;
        if (typeof id !== 'string' || !ID.test(id) || typeof said.id !== 'string' || !ID.test(said.id)
            // An agent is named by its id: whatever else is said here names nobody, and is refused as that, for good.
            || typeof to !== 'string' || to === '' || typeof text !== 'string' || text === '' || text.length > MAX_TEXT) throw new Error('that is not a message this workstation takes');
        const theirs = said.id;
        const look = () => {
            const contact = this.#contactOf(from);
            const agent = this.#p.agent(to);
            const sender = contact?.theirs.find((t) => t.id === theirs) ?? null;
            return { contact, agent, sender, way: contact === null || agent.at === 'gone' || sender === null ? 'closed' as const : passage(contact, { id: to }, sender) };
        };
        let now = look();
        let answered = false, asked = false;
        if ((now.way !== 'open' || !this.#p.contacts.fresh()) && this.#mayAsk(from.relationship)) {
            // The yes, the end of a pause, or the end of the connection may not have been heard here yet.
            asked = true;
            answered = await this.#p.contacts.refresh();
            now = look();
        }
        if (!this.#p.contacts.fresh()) throw new Error('this workstation cannot ask Tynn right now how things are');
        if (now.way === 'paused') throw new NotNow('the connection is paused');
        // The same words whoever it was for: which agents are here is not told this way.
        if (now.way === 'closed' || now.contact === null || now.sender === null) {
            // For good only when Tynn has said so since this message came: a yes may be younger than what is known here.
            if (!answered) throw new (asked ? Error : NotNow)('this workstation has not heard from Tynn yet how things are');
            throw new DefiniteRefusal('scope', NOT_CONNECTED);
        }
        // Received only by an agent that can receive (the owner, 2026-11-25). Not definite: the sender keeps it.
        if (!this.#canTake(to)) {
            this.#turnedAway.set(now.contact.id, (this.#turnedAway.get(now.contact.id) ?? new Set()).add(to));
            throw new NotNow('that agent cannot take mail right now');
        }
        const station = contactStation(now.contact.id);
        const { message } = await this.#p.inbox.receiveFromStation({
            station, stationName: now.contact.person, agentName: agentLabel(now.sender), person: true, id, from: contactPeer(station, now.sender), to: to as Participant, text,
            // This host's clock: the order of an agent's mail is not another person's to choose.
            sentAt: this.#stamp(),
        }, CONTACT_ARRIVAL_LIMITS);
        return { messageId: message.id };
    }

    #contactOf(from: { readonly station: string; readonly relationship: string }): Contact | null {
        return this.#p.contacts.contacts().find((c) => c.id === from.relationship && c.workstationId === from.station) ?? null;
    }

    #mayAsk(relationship: string): boolean {
        const at = this.#now();
        const last = this.#asked.get(relationship);
        if (last !== undefined && at - last < ASK_AGAIN_MS) return false;
        this.#asked.set(relationship, at);
        return true;
    }

    #now(): number {
        return (this.#p.now ?? Date.now)();
    }

    #stamp(): string {
        return new Date(this.#now()).toISOString();
    }
}
