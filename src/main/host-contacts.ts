import { join } from 'node:path';
import type { Contact, ContactKnock } from '../core/contacts.js';
import { withTynnVersion } from '../core/tynn-api-version.js';
import { TynnTooOldError, tynnTooOldFromText, type TynnTooOldLatch } from '../core/tynn-too-old.js';
import { ContactBook, type TynnAnswer } from './contact-book.js';
import type { HostHttpsFetch } from './host-https-fetch.js';
import type { SocketLike } from './issue-watch-client.js';
import type { PopJwk } from './relay-wire.js';
import { readJson, writeJsonAtomic } from './store.js';
import { WorkstationChannel } from './workstation-channel.js';

/** One call may take this long. */
const CALL_TIMEOUT_MS = 20_000;
/** Read again without a push this often: a network may let calls through and no socket. */
export const CONTACTS_RECHECK_MS = 5 * 60_000;

/** Longer than this without the other side, or without Tynn here, and a connection is over: it takes a new Knock (Tynn #1556). */
export const CONTACTS_LASTING_MS = 15 * 60_000;
const END_AGAIN_MS = 60_000;
/** How long a quit waits for Tynn to hear that the connections end. */
const LEAVE_MS = 5_000;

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
    readonly #ports: HostContactsPorts;
    readonly #call: WorkstationCall;
    #workstation: string | null = null;
    #cancelRecheck: (() => void) | null = null;
    /** When Tynn last answered, kept on disk: how long this host was away. */
    #heardAt: number | null = null;
    /** Since when each contact with a connection is away. */
    readonly #away = new Map<string, number>();
    /** When each connection was last asked to end: every answer of Tynn is a read, and a read must not ask at once again. */
    readonly #ended = new Map<string, number>();
    #looking: Promise<void> = Promise.resolve();
    #stopped = false;

    static async open(ports: HostContactsPorts): Promise<HostContacts> {
        const contacts = new HostContacts(ports);
        await contacts.book.load();
        const { at } = await readJson<{ at?: unknown }>(contacts.#heardFile, {});
        contacts.#heardAt = typeof at === 'number' ? at : null;
        return contacts;
    }

    private constructor(ports: HostContactsPorts) {
        this.#ports = ports;
        const workstation = (): string | null => this.#workstation;
        const call = this.#call = workstationCalls({ ...ports, workstation });
        this.book = new ContactBook({
            file: join(ports.home, 'contacts.json'),
            host: (method, path, body) => call(method, `/relationships${path}`, body),
            onChange: ports.onChange,
            onRead: () => { void this.#heard(); },
        });
        this.channel = new WorkstationChannel({ workstation, request: call, socket: ports.socket, schedule: ports.schedule, ...(ports.log ? { log: ports.log } : {}) });
        this.channel.on('relationship.changed', () => { void this.book.refresh(); });
        this.channel.onLive(() => { void this.book.refresh(); });
    }

    mailGrant(relationship: string, popJwk: PopJwk): Promise<ContactGrant> {
        return mintContactGrant(this.#call, relationship, popJwk);
    }

    /** How many connections stand: a host that has one is not idle. */
    connections(): number {
        return this.book.contacts().reduce((n, c) => n + connectionsOf(c).length, 0);
    }

    /** Genie is quit: every connection ends, and Tynn is told so while there is time. */
    async leave(): Promise<void> {
        let cancel: () => void = () => {};
        const late = new Promise<void>((resolve) => { const t = setTimeout(resolve, LEAVE_MS); cancel = () => clearTimeout(t); });
        await Promise.race([Promise.all(this.book.contacts().map((c) => this.#end(c))), late]);
        cancel();
    }

    look(): Promise<void> {
        this.#looking = this.#looking.then(() => this.#look());
        return this.#looking;
    }

    stop(): void {
        this.#stopped = true;
        this.#cancelRecheck?.();
        this.#cancelRecheck = null;
        this.channel.stop();
    }

    get #heardFile(): string {
        return join(this.#ports.home, 'contacts-heard.json');
    }

    /** Tynn answered: whoever was away too long, this host or a contact, has lost their connections. */
    async #heard(): Promise<void> {
        const now = (this.#ports.now ?? Date.now)();
        const weWereAway = this.#heardAt !== null && now - this.#heardAt >= CONTACTS_LASTING_MS;
        this.#heardAt = now;
        const over = this.book.contacts().filter((c) => {
            if (c.status !== 'offline' || connectionsOf(c).length === 0) this.#away.delete(c.id);
            else if (!this.#away.has(c.id)) this.#away.set(c.id, now);
            return weWereAway || now - (this.#away.get(c.id) ?? now) >= CONTACTS_LASTING_MS;
        });
        await writeJsonAtomic(this.#heardFile, { at: now }).catch((error: unknown) => this.#ports.log?.(`contacts: when Tynn was last heard could not be kept: ${error instanceof Error ? error.message : String(error)}`));
        const listed = new Set(this.book.contacts().flatMap((c) => connectionsOf(c).map((k) => k.id)));
        for (const id of [...this.#ended.keys()]) if (!listed.has(id)) this.#ended.delete(id);
        for (const c of over) await this.#end(c, now);
    }

    async #end(contact: Contact, at: number | null = null): Promise<void> {
        for (const k of connectionsOf(contact)) {
            if (at !== null) {
                if (at - (this.#ended.get(k.id) ?? -Infinity) < END_AGAIN_MS) continue;
                this.#ended.set(k.id, at);
            }
            await this.book.close(contact.id, k.id);
        }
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
