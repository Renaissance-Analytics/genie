import { DefiniteRefusal } from '../core/cross-station.js';
import { guestAgents, guestSender, readGuestSender, type GuestAgent, type GuestMailMethod, type GuestMailPush } from '../core/guest-mail.js';
import type { AgentRecord } from '../core/identity.js';
import type { Participant } from '../core/inbox.js';
import type { CrossStationSend } from './cross-station-host.js';
import type { InboxStore, StationArrivalLimits } from './inbox-store.js';

/**
 * AGENT MAIL FROM A SHARE LINK'S GUEST — the machine that receives it (Tynn #1268; the rules: core/guest-mail.ts).
 *
 * RemoteHost hands over each call with the {@link GuestMailLink} it came by: who the grant proved, and `check`, which looks
 * at the connection again and asks Tynn about its grant. Every message is checked, theirs and an agent's answer alike, and
 * nothing here takes the caller's word for who it is.
 *
 * An answer goes over the very connection the mail came by, once. Nothing is queued, dialled or retried: when that
 * connection is gone, so is the permission to write to them.
 */
export interface GuestMailLink {
    /** The connection's id. */
    readonly id: string;
    /** The person its grant proved, as `guest-<hash>`. */
    readonly guest: string;
    /** Their name as Tynn says it: how they are shown, never who they are. */
    readonly person: string;
    readonly workspaceId: string | null;
    /** Why it carries no mail NOW, from what this host knows; null = it does. */
    refusal(): string | null;
    /** The same, with its grant asked about again; one that no longer holds ends the connection. */
    check(): Promise<string | null>;
    push(payload: GuestMailPush): void;
}

export interface GuestMailPorts {
    readonly inbox: InboxStore;
    readonly hostName: string;
    readonly roster: () => readonly AgentRecord[];
    readonly slugs: () => ReadonlyMap<string, string>;
    readonly asleep: () => ReadonlySet<string>;
    /** Why this agent cannot take mail right now, in words; null = it can. */
    readonly cannotReceive?: (agentId: string) => string | null;
    readonly log: (line: string) => void;
    readonly now?: () => number;
    /** How long their Genie has to say it took an answer; default 10 s. */
    readonly answerMs?: number;
    readonly limits?: StationArrivalLimits;
}

/** What one person may hand this host, over all their connections: far less than the owner's own workstations may. */
export const GUEST_ARRIVAL_LIMITS: StationArrivalLimits = { perMinute: 30, perDay: 500 };
const MAX_TEXT = 256 * 1024;
const ANSWER_MS = 10_000;

type Taken = 'taken' | 'refused' | 'silent' | 'left';

interface Live {
    readonly link: GuestMailLink;
    /** Who wrote to whom over this connection, `<agent id>|<sender>`: who may be answered. */
    readonly wrote: Set<string>;
    /** Their ids for what they sent over it: whose reads they are told. */
    readonly theirs: Set<string>;
    readonly waiting: Map<string, (outcome: Taken) => void>;
}

export class GuestMailHost {
    readonly #p: GuestMailPorts;
    /** Connections that sent mail, oldest first; one that only looked is not here. */
    readonly #live = new Map<string, Live>();
    #offRead: (() => void) | null = null;
    #offOpen: (() => void) | null = null;

    constructor(ports: GuestMailPorts) {
        this.#p = ports;
    }

    start(): void {
        this.#offRead ??= this.#p.inbox.onRead(() => { void this.#tellReads(); });
        // An answer that was on its way when Genie closed: its connection is gone, so it was not delivered.
        const settle = (): void => { void this.#settleLeft().catch((error: unknown) => this.#p.log(`guest mail: what was on its way could not be settled: ${words(error)}`)); };
        settle();
        // The mail could not be opened when this began (Tynn #1257).
        this.#offOpen ??= this.#p.inbox.onOpen((open) => { if (open) settle(); });
    }

    stop(): void {
        this.#offRead?.();
        this.#offRead = null;
        this.#offOpen?.();
        this.#offOpen = null;
        for (const id of [...this.#live.keys()]) this.left(id);
    }

    /** That connection ended: nobody is answered over it any more, and what waits for an answer is told now. */
    left(id: string): void {
        const live = this.#live.get(id);
        if (!live) return;
        this.#live.delete(id);
        for (const done of [...live.waiting.values()]) done('left');
    }

    /** A guest's call. RemoteHost has checked the connection, except for `took`, which only ends a wait of this host's own. */
    async handle(method: GuestMailMethod, arg: unknown, link: GuestMailLink): Promise<unknown> {
        switch (method) {
            case 'guestmail.roster':
                return { agents: this.#agents(link).map(({ name, workspace, closed }) => ({ name, workspace, closed })) };
            case 'guestmail.deliver':
                return this.#receive(arg, link);
            case 'guestmail.took': {
                const { id, taken } = (arg ?? {}) as { id?: unknown; taken?: unknown };
                const done = typeof id === 'string' ? this.#live.get(link.id)?.waiting.get(id) : undefined;
                done?.(taken === true ? 'taken' : 'refused');
                return { settled: done !== undefined };
            }
            case 'guestmail.read': {
                let changed = 0;
                for (const r of this.#readsOf(arg)) changed += await this.#p.inbox.peerRead(link.guest, [r.id], r.readAt);
                return { changed };
            }
        }
    }

    #agents(link: GuestMailLink): GuestAgent[] {
        return guestAgents(this.#p.roster(), this.#p.slugs(), this.#p.asleep(), link.workspaceId);
    }

    async #receive(arg: unknown, link: GuestMailLink): Promise<{ messageId: string }> {
        const here = this.#p.hostName;
        const a = (arg ?? {}) as Record<string, unknown>;
        const said = (a.from ?? {}) as Record<string, unknown>;
        const from = typeof said.name === 'string' && typeof said.workspace === 'string' ? guestSender(link.guest, said.name, said.workspace) : null;
        const { id, to, text } = a;
        if (from === null || typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(id) || typeof to !== 'string' || to === '' || to.length > 300
            || typeof text !== 'string' || text === '' || text.length > MAX_TEXT) throw new Error(`that is not a message ${here} takes`);
        // Only among the agents this link may see, by the address the list gave them: never an id, never one it was not shown.
        const named = this.#agents(link).filter((g) => `${g.name}@${g.workspace}`.toLowerCase() === to.toLowerCase());
        const target = named.length === 1 ? named[0]! : null;
        if (target === null) throw new DefiniteRefusal('no-address', `nobody at ${to} on ${here}`);
        if (target.closed !== null) throw new DefiniteRefusal('scope', `${to} on ${here} ${target.closed}`);
        const cannot = this.#p.cannotReceive?.(target.id) ?? null;
        if (cannot !== null) throw new Error(`${to} on ${here} cannot take mail right now: ${cannot}`);
        const live = this.#live.get(link.id) ?? { link, wrote: new Set<string>(), theirs: new Set<string>(), waiting: new Map() };
        this.#live.set(link.id, live);
        const { message } = await this.#p.inbox.receiveFromStation({
            station: link.guest, stationName: link.person, person: true, id, from, to: target.id as Participant, text,
            // This host's clock: the order of an agent's mail is not a stranger's to choose.
            sentAt: new Date((this.#p.now ?? Date.now)()).toISOString(),
        }, this.#p.limits ?? GUEST_ARRIVAL_LIMITS);
        // A repeat of an id answers with the first message, whoever that was to: only what it says is remembered.
        live.wrote.add(pair(message.to, message.from));
        live.theirs.add(id);
        return { messageId: message.id };
    }

    /** `agentinbox send` to a guest's agent. `null`: `to` is not one. */
    async send(caller: AgentRecord, to: string, text: string): Promise<CrossStationSend | null> {
        const peer = readGuestSender(to);
        if (peer === null) return null;
        const no = (reason: string): CrossStationSend => ({ ok: false, reason });
        const mine = pair(caller.id, to);
        // The newest connection that sender wrote over: a person may be here from two machines.
        const live = [...this.#live.values()].reverse().find((l) => l.wrote.has(mine));
        const never = `${peer.name}@${peer.workspace} is another person’s agent: you can answer it only while they are connected and after it wrote to you. Nothing was sent.`;
        if (!live) return no(never);
        if (text === '' || text.length > MAX_TEXT) return no('that text is empty or too long; nothing was sent');
        const { link } = live;
        const refused = await link.check();
        if (refused !== null) return no(`${refused}. Nothing was sent.`);
        const me = this.#agents(link).find((g) => g.id === caller.id);
        if (this.#live.get(link.id) !== live || me === undefined) return no(never);

        const message = await this.#p.inbox.send({ from: caller.id, to: to as Participant, text, outbound: { station: link.guest, stationName: link.person, person: true } });
        // The write took a moment: what changed meanwhile counts.
        const since = link.refusal();
        const late = this.#live.get(link.id) !== live ? never : since === null ? null : `${since}. Nothing was sent.`;
        if (late !== null) {
            await this.#p.inbox.settleOutbound(message.id, { state: 'refused', reason: late });
            return no(late);
        }
        const outcome = await new Promise<Taken>((resolve) => {
            const done = (o: Taken) => { clearTimeout(timer); live.waiting.delete(message.id); resolve(o); };
            const timer = setTimeout(() => done('silent'), this.#p.answerMs ?? ANSWER_MS);
            timer.unref?.();
            live.waiting.set(message.id, done);
            link.push({ kind: 'mail', id: message.id, from: { name: me.name, workspace: me.workspace }, to: `${peer.name}@${peer.workspace}`, text, sentAt: message.sentAt });
        });
        if (outcome === 'taken') {
            await this.#p.inbox.settleOutbound(message.id, { state: 'delivered' });
            return { ok: true, messageId: message.id, delivered: true, queued: false };
        }
        // In this Genie's own words: what theirs would say is a stranger's text in this agent's tool result.
        const reason = outcome === 'refused' ? `${link.person}’s Genie did not take it. Nothing was sent.`
            : outcome === 'left' ? `${link.person} left before their Genie said it took it, so it may not have arrived.`
                : `${link.person}’s Genie did not say it took it, so it may not have arrived.`;
        await this.#p.inbox.settleOutbound(message.id, { state: 'refused', reason });
        return no(reason);
    }

    /** Which of a guest's messages were read here, told once, over the connection they came by. */
    async #tellReads(): Promise<void> {
        for (const live of [...this.#live.values()]) {
            if (live.theirs.size === 0 || live.link.refusal() !== null) continue;
            const reads = this.#p.inbox.receiptsOwed(live.link.guest).filter((r) => live.theirs.has(r.id));
            if (reads.length === 0) continue;
            // Taken off before the write: another read meanwhile does not tell them again.
            for (const r of reads) live.theirs.delete(r.id);
            live.link.push({ kind: 'read', reads });
            await this.#p.inbox.markReceiptsSent(live.link.guest, reads.map((r) => r.id)).catch((error: unknown) => this.#p.log(`guest mail: receipts could not be kept: ${words(error)}`));
        }
    }

    async #settleLeft(): Promise<void> {
        const waiting = new Set([...this.#live.values()].flatMap((l) => [...l.waiting.keys()]));
        for (const m of this.#p.inbox.outboundToPeople()) {
            if (!waiting.has(m.id)) await this.#p.inbox.settleOutbound(m.id, { state: 'refused', reason: 'Genie closed before it was taken, so it may not have arrived.' });
        }
    }

    #readsOf(arg: unknown): Array<{ id: string; readAt: string }> {
        const reads = (arg as { reads?: unknown } | null)?.reads;
        if (!Array.isArray(reads) || reads.length > 1_000) throw new Error('that is not a list of reads');
        const at = new Date((this.#p.now ?? Date.now)()).toISOString();
        return reads.flatMap((r: unknown) => (typeof (r as { id?: unknown } | null)?.id === 'string' ? [{ id: (r as { id: string }).id, readAt: at }] : []));
    }
}

const pair = (agentId: string, sender: string): string => `${agentId}|${sender}`;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
