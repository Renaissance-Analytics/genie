import { join } from 'node:path';
import { SHOWN_MAX, sameAgent, sameList, shownAgents, type Contact, type ContactAgent, type ContactKnock, type OwnAgent } from '../core/contacts.js';
import { withTynnVersion } from '../core/tynn-api-version.js';
import { TynnTooOldError, tynnTooOldFromText, type TynnTooOldLatch } from '../core/tynn-too-old.js';
import { ContactBook, type ContactResult, type TynnAnswer } from './contact-book.js';
import type { HostHttpsFetch } from './host-https-fetch.js';
import type { SocketLike } from './issue-watch-client.js';
import type { PopJwk } from './relay-wire.js';
import { WorkstationChannel } from './workstation-channel.js';

/** One call may take this long. */
const CALL_TIMEOUT_MS = 20_000;
/** Read again without a push this often: a network may let calls through and no socket. */
export const CONTACTS_RECHECK_MS = 5 * 60_000;
/** How often this host looks whether the clock went on without it, and by how much more than that it was asleep. */
export const CONTACTS_WAKE_LOOK_MS = 15_000;
const ASLEEP_MS = 30_000;

export type WorkstationCall = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => Promise<TynnAnswer>;

export interface WorkstationCallPorts {
    readonly tynnHost: string;
    /** This workstation in Tynn, or null while it is none. */
    readonly workstation: () => string | null;
    readonly authHeader: () => Promise<string>;
    readonly fetch: HostHttpsFetch;
    readonly tooOld: TynnTooOldLatch;
}

/** Calls under `/api/v1/workstations/{id}`, signed with this workstation's key: nobody has to be signed in. Throws when there is no answer. */
export function workstationCalls(ports: WorkstationCallPorts): WorkstationCall {
    const base = ports.tynnHost.replace(/\/+$/, '');
    return async (method, path, body) => {
        const id = ports.workstation();
        if (id === null) throw new Error('This computer is no workstation in Tynn.');
        const held = ports.tooOld.current();
        if (held) throw new TynnTooOldError(held);
        const res = await ports.fetch(`${base}/api/v1/workstations/${encodeURIComponent(id)}${path}`, {
            method,
            headers: withTynnVersion({ accept: 'application/json', authorization: await ports.authHeader(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
        const text = await res.text();
        const refused = tynnTooOldFromText(res.status, text);
        if (refused) {
            ports.tooOld.note(refused);
            throw new TynnTooOldError(refused);
        }
        try {
            return { status: res.status, body: text === '' ? null : JSON.parse(text) as unknown };
        } catch {
            return { status: res.status, body: null };
        }
    };
}

export interface ContactGrant { readonly token: string; readonly workstationId: string; readonly relayEndpoint: string; readonly hostPublicKey: string | null }

/** Tynn's pass to bring agent mail to a contact's workstation (Tynn #1556), made only while agents of the two are connected. Throws in words. */
export async function mintContactGrant(call: WorkstationCall, relationship: string, popJwk: PopJwk): Promise<ContactGrant> {
    const { status, body } = await call('POST', `/relationships/${encodeURIComponent(relationship)}/mail-grant`, { pop_jwk: popJwk });
    const b = (body !== null && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const { token, workstation_id: workstationId, relay_endpoint: relayEndpoint, host_public_key: key, message } = b;
    if (status < 200 || status >= 300) throw new Error(typeof message === 'string' && message !== '' ? message : `Tynn gave no way to that contact (HTTP ${status})`);
    if (typeof token !== 'string' || typeof workstationId !== 'string' || typeof relayEndpoint !== 'string' || relayEndpoint === '') throw new Error('Tynn answered without a grant and a relay');
    return { token, workstationId, relayEndpoint, hostPublicKey: typeof key === 'string' && key !== '' ? key : null };
}

const connectionsOf = (c: Contact): ContactKnock[] => c.knocks.filter((k) => k.state === 'connected');

export interface HostContactsPorts extends Omit<WorkstationCallPorts, 'workstation'> {
    readonly home: string;
    /** This machine's identity at Tynn. A key that cannot be read rejects: that is not having none. */
    readonly identity: () => Promise<{ readonly workstationId: string } | null>;
    readonly socket: (url: string) => SocketLike;
    readonly schedule: (fn: () => void, ms: number) => () => void;
    readonly onChange: () => void;
    /** A contact no longer stands, or is another workstation: whatever it has open here ends now. */
    readonly onLost?: () => void;
    /** Who has access to this workstation may have changed at Tynn. */
    readonly onAccess?: () => void;
    /** Every agent of this workstation, or null while that cannot be said for sure. */
    readonly agents?: () => readonly OwnAgent[] | null;
    readonly now?: () => number;
    readonly log?: (line: string) => void;
}

/**
 * THE CONTACTS OF A RUNNING HOST (Tynn #1555, #1556): the list, this workstation's channel, and when each is read again. It is
 * the host's, so it goes on with every window closed. `look` is called whenever this machine may have become a workstation, or
 * another one; the same one keeps its line.
 */
export class HostContacts {
    readonly book: ContactBook;
    readonly channel: WorkstationChannel;
    /** Calls signed as this workstation, for whatever else the host asks Tynn as itself. */
    readonly call: WorkstationCall;
    readonly #ports: HostContactsPorts;
    #workstation: string | null = null;
    #cancelRecheck: (() => void) | null = null;
    #cancelWakeLook: (() => void) | null = null;
    /** When this host was last seen awake, by the wall clock. */
    #awakeAt: number;
    /** When Tynn last answered with the list; -Infinity again once something may have been missed. */
    #heardAt = -Infinity;
    /** The list of agents each contact was told last, so one Tynn did not take is not said over and over. */
    readonly #told = new Map<string, { readonly list: string; readonly at: number }>();
    /** The contacts that stood at the last change, with their workstations. */
    #standing = new Map<string, string>();
    /** Since when an agent a contact sees is not found here, by contact and agent. */
    #gone = new Map<string, number>();
    #telling: Promise<void> = Promise.resolve();
    #looking: Promise<void> = Promise.resolve();
    #stopped = false;

    static async open(ports: HostContactsPorts): Promise<HostContacts> {
        const contacts = new HostContacts(ports);
        await contacts.book.load();
        return contacts;
    }

    private constructor(ports: HostContactsPorts) {
        this.#ports = ports;
        this.#awakeAt = this.#now();
        const workstation = (): string | null => this.#workstation;
        const call = this.call = workstationCalls({ ...ports, workstation });
        this.book = new ContactBook({
            file: join(ports.home, 'contacts.json'),
            host: (method, path, body) => { this.#slept(); return call(method, `/relationships${path}`, body); },
            onChange: () => { this.#lookLost(); ports.onChange(); this.agentsChanged(); },
            onRead: () => { this.#heardAt = this.#now(); },
            ...(ports.log ? { log: ports.log } : {}),
        });
        this.channel = new WorkstationChannel({ workstation, request: call, socket: ports.socket, schedule: ports.schedule, ...(ports.log ? { log: ports.log } : {}) });
        this.channel.on('relationship.changed', () => { void this.book.refresh(); });
        // Who has access to this workstation changed (Tynn #1117). What was rung while it was off the channel was not heard.
        this.channel.on('workstation.access.changed', () => { ports.onAccess?.(); });
        this.channel.onLive(() => { void this.book.refresh(); ports.onAccess?.(); });
        this.channel.onDown(() => { this.#missed(); void this.book.refresh(); });
        this.#lookAwake();
    }

    #lookLost(): void {
        const was = this.#standing;
        this.#standing = new Map(this.book.contacts().filter((c) => c.stands).map((c) => [c.id, c.workstationId]));
        if ([...was].some(([id, station]) => this.#standing.get(id) !== station)) this.#ports.onLost?.();
    }

    /** What was rung meanwhile was not heard: nothing is taken by this list until Tynn has answered again. */
    #missed(): void {
        this.#heardAt = -Infinity;
        this.book.outdate();
    }

    /** The clock went on much further than this host did: the machine slept. Asked at each use too, so it is known before a timer runs. */
    #slept(): boolean {
        const now = this.#now(), slept = now - this.#awakeAt > CONTACTS_WAKE_LOOK_MS + ASLEEP_MS;
        this.#awakeAt = now;
        if (slept) this.#missed();
        return slept;
    }

    #lookAwake(): void {
        this.#cancelWakeLook = this.#ports.schedule(() => {
            if (this.#stopped) return;
            if (this.#slept()) void this.book.refresh();
            this.#lookAwake();
        }, CONTACTS_WAKE_LOOK_MS);
    }

    mailGrant(relationship: string, popJwk: PopJwk): Promise<ContactGrant> {
        return mintContactGrant(this.call, relationship, popJwk);
    }

    /** How many connections stand: a host that has one is not idle. */
    connections(): number {
        return this.book.contacts().reduce((n, c) => n + connectionsOf(c).length, 0);
    }

    /** What it holds is from now. After a sleep, a channel that dropped, or ten minutes without an answer it is not, and nothing is taken by it. */
    fresh(): boolean {
        if (this.#slept()) void this.book.refresh();
        return this.book.known() && this.#now() - this.#heardAt < 2 * CONTACTS_RECHECK_MS;
    }

    /** The agents here, or what a contact was given, may have changed: tells Tynn where a contact should see others than it does. */
    agentsChanged(): void {
        this.#telling = this.#telling.then(() => this.#tellAgents()).catch((error: unknown) => this.#ports.log?.(`contacts: the agents here could not be told: ${error instanceof Error ? error.message : String(error)}`));
    }

    /**
     * The person picks which agents here a contact sees, where they are the one who visits: `agents` are ticked, `off` were just
     * taken off. One that is neither was not asked about, and stays; where it is not found here now, it waits like any other.
     */
    async show(id: string, agents: readonly string[], off: readonly string[]): Promise<ContactResult> {
        const contact = this.book.contacts().find((c) => c.id === id);
        const own = this.#ports.agents?.() ?? null;
        if (contact === undefined) return { ok: false, reason: 'This contact is no longer there.' };
        if (contact.rights.on === 'yours') return { ok: false, reason: 'They see the agents of the workspaces you gave them.' };
        if (own === null) return { ok: false, reason: 'Genie cannot read your agents right now. Nothing was changed.' };
        const stays = contact.ours.filter((a) => !off.includes(a.id));
        const picked = shownAgents({ ...contact, ours: own.filter((o) => agents.includes(o.id) || stays.some((a) => sameAgent(a, o))) }, own);
        const waits = this.#waits(contact, stays.filter((a) => !picked.some((b) => sameAgent(a, b))), this.#gone);
        return this.book.show(id, [...waits, ...picked].slice(0, SHOWN_MAX));
    }

    /**
     * Leaving the list ends its connection, so an agent leaves when it is still gone a while later, not at the first look: a
     * folder or a project.json can be unreadable for a moment. Which of the `missing` still wait; `gone` keeps since when.
     */
    #waits(contact: Contact, missing: readonly ContactAgent[], gone: Map<string, number>): ContactAgent[] {
        return missing.filter((a) => {
            const key = `${contact.id} ${a.id}`;
            const since = this.#gone.get(key) ?? this.#now();
            gone.set(key, since);
            return this.#now() - since < CONTACTS_RECHECK_MS;
        });
    }

    async #tellAgents(): Promise<void> {
        const own = this.#ports.agents?.() ?? null;
        const workstation = this.#workstation;
        if (own === null || !this.fresh()) return;
        const gone = new Map<string, number>();
        const lists = this.book.contacts().map((contact) => {
            const agents = shownAgents(contact, own);
            const waits = this.#waits(contact, contact.ours.filter((a) => !agents.some((b) => sameAgent(a, b))), gone);
            return { contact, agents: [...waits, ...agents].slice(0, SHOWN_MAX) };
        });
        this.#gone = gone;
        for (const { contact, agents } of lists) {
            if (this.#stopped || this.#workstation !== workstation) return;
            if (!contact.stands || sameList(agents, contact.ours)) continue;
            // Changed while another contact was told, maybe by the person: this list is from before it. The change itself looks again.
            const now = this.book.contacts().find((c) => c.id === contact.id);
            if (now === undefined || !sameList(now.ours, contact.ours)) continue;
            const list = JSON.stringify(agents);
            const last = this.#told.get(contact.id);
            if (last?.list === list && this.#now() - last.at < CONTACTS_RECHECK_MS) continue;
            this.#told.set(contact.id, { list, at: this.#now() });
            const said = await this.book.show(contact.id, agents);
            if (!said.ok) this.#ports.log?.(`contacts: Tynn did not take the agents here: ${said.reason}`);
        }
    }

    look(): Promise<void> {
        this.#looking = this.#looking.then(() => this.#look());
        return this.#looking;
    }

    stop(): void {
        this.#stopped = true;
        this.#cancelRecheck?.();
        this.#cancelRecheck = null;
        this.#cancelWakeLook?.();
        this.#cancelWakeLook = null;
        this.channel.stop();
    }

    #now(): number {
        return (this.#ports.now ?? Date.now)();
    }

    async #look(): Promise<void> {
        if (this.#stopped) return;
        this.#cancelRecheck?.();
        this.#cancelRecheck = this.#ports.schedule(() => { void this.look().then(() => (this.#stopped ? undefined : this.book.refresh())); }, CONTACTS_RECHECK_MS);
        let id: string | null;
        try {
            id = (await this.#ports.identity())?.workstationId ?? null;
        } catch (error) {
            this.#ports.log?.(`contacts: this workstation's key could not be read: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        if (this.#stopped || id === this.#workstation) return;
        this.#workstation = id;
        this.book.forget();
        if (id === null) return this.channel.stop();
        this.channel.start();
        void this.book.refresh();
    }
}
