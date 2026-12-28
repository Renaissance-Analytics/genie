import { createHash } from 'node:crypto';
import { machineName } from '../core/browser-machines.js';
import { parseStationAddress } from '../core/cross-station.js';
import { CAP_GUEST_MAIL, GUEST_MAIL_EVENT, oneLine, readGuestRoster, readVisitPeer, visitPeer, visitWord, type GuestMailMethod, type VisitMail } from '../core/guest-mail.js';
import type { AgentRecord } from '../core/identity.js';
import { SYSTEM_WORKSPACE, type Participant } from '../core/inbox.js';
import { isOsAgent } from '../core/os-agent.js';
import type { CrossStationSend, RemotePeer } from './cross-station-host.js';
import { GUEST_ARRIVAL_LIMITS } from './guest-mail-host.js';
import type { InboxStore } from './inbox-store.js';

/**
 * AGENT MAIL OVER A SHARE LINK — the visitor's side (Tynn #1268; the rules: core/guest-mail.ts, the other end:
 * guest-mail-host.ts). A window here is connected to another person's machine; this Genie speaks beside it on the same
 * connection, for the agents the person ticked there and no other.
 *
 * - Nothing is ticked when a connection opens. To an agent that is not ticked, that machine does not exist.
 * - This Genie's calls have NEGATIVE ids, a window's have positive ones; their answers and that machine's mail events are
 *   taken out before the window hears the rest (`heard`).
 * - Mail comes in only as an answer: to a ticked agent, from one it wrote to over this very connection.
 * - What the other machine says is a stranger's word: names are read strictly, its reasons are quoted, one short line.
 */
export interface GuestMailVisitorPorts {
    readonly inbox: InboxStore;
    readonly roster: () => readonly AgentRecord[];
    readonly slugs: () => ReadonlyMap<string, string>;
    readonly asleep: () => ReadonlySet<string>;
    readonly cannotReceive?: (agentId: string) => string | null;
    readonly log: (line: string) => void;
    readonly now?: () => number;
    /** How long that machine has to answer; default 15 s. */
    readonly answerMs?: number;
    /** How long the agents it listed are kept for `agentinbox list`; default 30 s. */
    readonly rosterTtlMs?: number;
}

const ANSWER_MS = 15_000;
const ROSTER_TTL_MS = 30_000;
const MAX_TEXT = 256 * 1024;
// How that machine's Genie writes them (remote-host.ts `#send`); anything written another way reaches the window, which knows neither.
const OUR_ANSWER = '{"kind":"result","id":-';
const OUR_EVENT = `{"kind":"event","channel":"${GUEST_MAIL_EVENT}"`;

type Answer = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly reason: string; readonly code: string | null } | 'silent' | 'left';

interface Visit {
    readonly id: string;
    /** Its Tynn workstation, as this inbox names it: `visit-<hash>`. */
    readonly station: string;
    readonly host: string;
    readonly word: string;
    /** Why this connection carries no mail at all; null = it does. */
    readonly refusal: string | null;
    readonly send: (text: string) => void;
    readonly ticked: Set<string>;
    /** Who wrote to whom over it, `<agent id>|<peer>`: who may answer. */
    readonly wrote: Set<string>;
    /** Their ids for what they sent over it: whose reads they are told. */
    readonly theirs: Set<string>;
    readonly calls: Map<number, (answer: Answer) => void>;
    roster: { readonly agents: NonNullable<VisitMail['theirs']>; readonly at: number } | null;
}

export class GuestMailVisitor {
    readonly #p: GuestMailVisitorPorts;
    readonly #visits = new Map<string, Visit>();
    #offRead: (() => void) | null = null;
    #next = 0;

    constructor(ports: GuestMailVisitorPorts) {
        this.#p = ports;
    }

    start(): void {
        this.#offRead ??= this.#p.inbox.onRead(() => { void this.#tellReads(); });
    }

    stop(): void {
        this.#offRead?.();
        this.#offRead = null;
        for (const id of [...this.#visits.keys()]) this.left(id);
    }

    // ---- the connection (device-link-service.ts) -----------------------------------------------------------------------

    /** That machine let the window in: `welcome` says who this connection is there. The owner's own machine is no visit. */
    joined(channel: { readonly id: string; readonly workstationId: string; readonly send: (text: string) => void }, welcome: Readonly<Record<string, unknown>>): void {
        if (welcome.isOwner !== false) return;
        const host = machineName(welcome.host);
        const hash = createHash('sha256').update(channel.workstationId).digest('hex');
        const caps = Array.isArray(welcome.capabilities) ? welcome.capabilities : [];
        const refusal = welcome.compatible === false || !caps.some((c) => typeof c === 'string' && c.split('@')[0] === CAP_GUEST_MAIL) ? `${host} needs a newer Genie`
            : welcome.readonly === false ? null : `this link gives read-only access to ${host}, so it carries no agent mail`;
        this.#visits.set(channel.id, {
            id: channel.id, station: `visit-${hash.slice(0, 32)}`, host, word: visitWord(host, hash.slice(0, 6)), refusal, send: channel.send,
            ticked: new Set(), wrote: new Set(), theirs: new Set(), calls: new Map(), roster: null,
        });
    }

    left(channelId: string): void {
        const visit = this.#visits.get(channelId);
        if (!visit) return;
        this.#visits.delete(channelId);
        for (const done of [...visit.calls.values()]) done('left');
    }

    /** A frame from that machine. True: it was for this Genie, and the window does not hear it. */
    heard(channelId: string, text: string): boolean {
        const answer = text.startsWith(OUR_ANSWER);
        if (!answer && !text.startsWith(OUR_EVENT)) return false;
        const visit = this.#visits.get(channelId);
        let frame: Record<string, unknown>;
        try { frame = JSON.parse(text) as Record<string, unknown>; } catch { return true; }
        if (!visit) return true;
        if (answer) {
            visit.calls.get(frame.id as number)?.(frame.ok === true ? { ok: true, value: frame.value }
                : { ok: false, reason: typeof frame.reason === 'string' ? frame.reason : '', code: typeof frame.code === 'string' ? frame.code : null });
            return true;
        }
        void this.#pushed(visit, frame.payload).catch((error: unknown) => this.#p.log(`guest mail: ${visit.host}: ${words(error)}`));
        return true;
    }

    // ---- the window (`deviceLink.agentMail`) ----------------------------------------------------------------------------

    /** What the person sees and ticks for that connection; null = it is no visit. `change`: one agent on or off, or none at all. */
    async state(channelId: string, change?: unknown): Promise<VisitMail | null> {
        const visit = this.#visits.get(channelId);
        if (!visit) return null;
        const c = (change ?? null) as { agentId?: unknown; on?: unknown; none?: unknown } | null;
        if (c?.none === true) visit.ticked.clear();
        else if (typeof c?.agentId === 'string' && visit.refusal === null) {
            const id = c.agentId;
            if (c.on !== true) visit.ticked.delete(id);
            else if (this.#mine().some((a) => a.id === id && a.closed === null)) visit.ticked.add(id);
        }
        let refusal = visit.refusal;
        let theirs: VisitMail['theirs'] = null;
        if (refusal === null) {
            // A tick changes nothing there: what it listed a moment ago is shown again, so the row answers at once.
            const listed = await this.#roster(visit, c === null ? 0 : this.#p.rosterTtlMs ?? ROSTER_TTL_MS);
            if (typeof listed === 'string') refusal = listed;
            else theirs = listed;
        }
        return { host: visit.host, refusal, mine: this.#mine().map((a) => ({ ...a, on: visit.ticked.has(a.id) && a.closed === null })), theirs };
    }

    #mine(): Array<{ id: string; name: string; workspace: string; closed: string | null }> {
        const asleep = this.#p.asleep();
        const slugs = this.#p.slugs();
        return this.#p.roster().filter((r) => !asleep.has(r.workspaceId)).map((r) => ({
            id: r.id, name: r.name, workspace: isOsAgent(r) ? SYSTEM_WORKSPACE : slugs.get(r.workspaceId) ?? r.workspaceId,
            // It has full permissions here: a stranger's agent does not write to it.
            closed: isOsAgent(r) ? 'takes no mail from other people' : null,
        }));
    }

    /** The agents there, or why it does not say, in words. */
    async #roster(visit: Visit, ttlMs: number): Promise<NonNullable<VisitMail['theirs']> | string> {
        if (visit.roster && this.#now() - visit.roster.at < ttlMs) return visit.roster.agents;
        const answer = await this.#call(visit, 'guestmail.roster', {});
        if (answer === 'left') return `the connection to ${visit.host} ended`;
        if (answer === 'silent') return `${visit.host} did not answer`;
        if (!answer.ok) return quoted(`${visit.host} takes no agent mail now`, answer.reason);
        visit.roster = { agents: readGuestRoster(answer.value), at: this.#now() };
        return visit.roster.agents;
    }

    // ---- the agents (`agentinbox`) --------------------------------------------------------------------------------------

    /** The agents of the machines this one was ticked for, for `agentinbox list`. */
    async peers(caller: AgentRecord): Promise<RemotePeer[]> {
        if (!this.#open(caller)) return [];
        const lists = await Promise.all(this.#newest().filter((v) => v.ticked.has(caller.id)).map(async (v) => {
            const agents = await this.#roster(v, this.#p.rosterTtlMs ?? ROSTER_TTL_MS);
            if (typeof agents === 'string') return [];
            return agents.map((a): RemotePeer => ({ address: `${a.name}@${a.workspace}@${v.word}`, name: a.name, workspace: a.workspace, station: v.host, reachable: a.closed === null }));
        }));
        // One machine open in two windows is listed once.
        return [...new Map(lists.flat().map((p) => [p.address, p])).values()];
    }

    /** `agentinbox send` to an agent of a visited machine. `null`: `to` is not one. */
    async send(caller: AgentRecord, to: string, text: string): Promise<CrossStationSend | null> {
        const peer = readVisitPeer(to);
        const said = peer ? null : parseStationAddress(to);
        const visits = this.#newest().filter((v) => (peer ? v.station === peer.station : said !== null && v.word === said.station.toLowerCase()));
        if (!peer && visits.length === 0) return null;
        const no = (reason: string): CrossStationSend => ({ ok: false, reason });
        if (visits.length === 0) return no('you are not connected to that machine any more. Nothing was sent.');
        const { name, workspace } = (peer ?? said)!;
        const visit = visits.find((v) => v.ticked.has(caller.id));
        const address = `${name}@${workspace}@${(visit ?? visits[0]!).word}`;
        // Not ticked: nobody is there, whoever is.
        const nobody = `nobody at ${address}. Nothing was sent.`;
        if (!visit || !this.#open(caller)) return no(nobody);
        if (visit.refusal !== null) return no(`${visit.refusal}. Nothing was sent.`);
        const recipient = visitPeer(visit.station, name, workspace);
        const me = this.#mine().find((a) => a.id === caller.id);
        if (recipient === null || me === undefined) return no(nobody);
        if (text === '' || text.length > MAX_TEXT) return no('that text is empty or too long; nothing was sent');

        const message = await this.#p.inbox.send({ from: caller.id, to: recipient as Participant, text, outbound: { station: visit.station, stationName: visit.host, person: true } });
        // Before it goes: the answer may be here before the word that it arrived.
        const mine = pair(caller.id, recipient);
        const first = !visit.wrote.has(mine);
        visit.wrote.add(mine);
        // Unticked while it was kept: it does not go.
        const answer = visit.ticked.has(caller.id) ? await this.#call(visit, 'guestmail.deliver', { id: message.id, from: { name: me.name, workspace: me.workspace }, to: `${name}@${workspace}`, text }) : null;
        if (answer !== null && typeof answer === 'object' && answer.ok) {
            await this.#p.inbox.settleOutbound(message.id, { state: 'delivered' });
            return { ok: true, messageId: message.id, delivered: true, queued: false };
        }
        const arrivedMaybe = answer === 'left' || answer === 'silent';
        if (first && !arrivedMaybe) visit.wrote.delete(mine);
        const reason = answer === null ? nobody
            : answer === 'left' ? `the connection to ${visit.host} ended before it answered, so it may not have arrived.`
                : answer === 'silent' ? `${visit.host} did not answer, so it may not have arrived.`
                    : answer.code === 'no-address' ? nobody
                        : answer.code === 'scope' ? `${address} does not take mail from you (permission, not liveness). Nothing was sent.`
                            : `${quoted(`${visit.host} did not take it`, answer.ok ? '' : answer.reason)}. Nothing was sent.`;
        await this.#p.inbox.settleOutbound(message.id, { state: 'refused', reason });
        return no(reason);
    }

    // ---- what that machine sends ----------------------------------------------------------------------------------------

    async #pushed(visit: Visit, payload: unknown): Promise<void> {
        const p = (payload ?? {}) as Record<string, unknown>;
        if (p.kind === 'read') {
            const ids = (Array.isArray(p.reads) ? p.reads.slice(0, 1_000) : []).flatMap((r: unknown) => (typeof (r as { id?: unknown } | null)?.id === 'string' ? [(r as { id: string }).id] : []));
            // peerRead looks only at this inbox's own mail TO that machine.
            if (ids.length > 0) await this.#p.inbox.peerRead(visit.station, ids, new Date(this.#now()).toISOString());
            return;
        }
        if (p.kind !== 'mail' || typeof p.id !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(p.id)) return;
        const id = p.id;
        let taken = false;
        try {
            taken = await this.#take(visit, id, p);
        } finally {
            await this.#call(visit, 'guestmail.took', { id, taken });
        }
    }

    async #take(visit: Visit, id: string, p: Record<string, unknown>): Promise<boolean> {
        const said = (p.from ?? {}) as Record<string, unknown>;
        const from = visitPeer(visit.station, said.name, said.workspace);
        const { to, text } = p;
        if (from === null || typeof to !== 'string' || typeof text !== 'string' || text === '' || text.length > MAX_TEXT) return false;
        const target = this.#mine().filter((a) => a.closed === null && `${a.name}@${a.workspace}` === to && visit.ticked.has(a.id) && visit.wrote.has(pair(a.id, from)));
        if (target.length !== 1 || (this.#p.cannotReceive?.(target[0]!.id) ?? null) !== null) return false;
        await this.#p.inbox.receiveFromStation({
            station: visit.station, stationName: visit.host, person: true, id, from: from as Participant, to: target[0]!.id as Participant, text, sentAt: new Date(this.#now()).toISOString(),
        }, GUEST_ARRIVAL_LIMITS);
        visit.theirs.add(id);
        return true;
    }

    /** Which of their answers were read here, told once, over the connection they came by. */
    async #tellReads(): Promise<void> {
        for (const visit of [...this.#visits.values()]) {
            if (visit.theirs.size === 0) continue;
            const reads = this.#p.inbox.receiptsOwed(visit.station).filter((r) => visit.theirs.has(r.id));
            if (reads.length === 0) continue;
            for (const r of reads) visit.theirs.delete(r.id);
            const answer = await this.#call(visit, 'guestmail.read', { reads });
            if (typeof answer !== 'object' || !answer.ok) continue;
            await this.#p.inbox.markReceiptsSent(visit.station, reads.map((r) => r.id)).catch((error: unknown) => this.#p.log(`guest mail: receipts could not be kept: ${words(error)}`));
        }
    }

    // ---- the wire -------------------------------------------------------------------------------------------------------

    #call(visit: Visit, method: GuestMailMethod, arg: unknown): Promise<Answer> {
        if (this.#visits.get(visit.id) !== visit) return Promise.resolve('left');
        return new Promise((resolve) => {
            const id = -(++this.#next);
            const done = (answer: Answer) => { clearTimeout(timer); visit.calls.delete(id); resolve(answer); };
            const timer = setTimeout(() => done('silent'), this.#p.answerMs ?? ANSWER_MS);
            timer.unref?.();
            visit.calls.set(id, done);
            visit.send(JSON.stringify({ kind: 'call', id, method, args: [arg] }));
        });
    }

    /** Whether this agent may be ticked at all, as it is now. */
    #open(caller: AgentRecord): boolean {
        return this.#mine().some((a) => a.id === caller.id && a.closed === null);
    }

    #newest(): Visit[] {
        return [...this.#visits.values()].reverse();
    }

    #now(): number {
        return (this.#p.now ?? Date.now)();
    }
}

const pair = (agentId: string, peer: string): string => `${agentId}|${peer}`;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** This Genie's words, then that machine's, marked as its own. */
function quoted(ours: string, theirs: string): string {
    const said = oneLine(theirs, 160);
    return said === '' ? ours : `${ours}, saying: “${said}”`;
}
