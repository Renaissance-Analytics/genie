import { mayWrite, parseContacts, type AgentRef, type Contact, type ContactAgent } from '../core/contacts.js';
import { readJson, writeJsonAtomic } from './store.js';

/**
 * THE CONTACTS OF THIS WORKSTATION (Tynn #1555), held by the host, so they are there with no window open. Tynn is where they
 * live; this is what it said last. It is read again on every push and every time the channel comes back.
 *
 * A CUT IS OVER HERE FIRST: the relationship is gone from this workstation before Tynn is asked, the cut is kept on disk, and
 * Tynn is told until it no longer lists it. So it holds without a network, and after a restart.
 */
export interface TynnAnswer { readonly status: number; readonly body: unknown }

export interface ContactBookPorts {
    /** Where cuts that Tynn may not have heard are kept. */
    readonly file: string;
    /** A call signed with this workstation's key, under `/api/v1/workstations/{id}/relationships`. Throws when Tynn is not reached. */
    readonly host: (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => Promise<TynnAnswer>;
    readonly onChange: () => void;
    /** Tynn answered with the list, just now: before anybody is told of a change. */
    readonly onRead?: () => void;
}

/** `nextAt`: when it can be tried again, where Tynn said so. */
export type ContactResult = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly nextAt?: number };

const good = (status: number): boolean => status >= 200 && status < 300;
const enc = encodeURIComponent;

export class ContactBook {
    readonly #ports: ContactBookPorts;
    #list: readonly Contact[] | null = null;
    readonly #cut = new Set<string>();
    #reading: Promise<void> | null = null;
    #again = false;
    /** Bumped when this machine becomes another workstation: an answer asked for before says nothing any more. */
    #whose = 0;

    constructor(ports: ContactBookPorts) {
        this.#ports = ports;
    }

    async load(): Promise<void> {
        const kept = await readJson<{ cut?: unknown }>(this.#ports.file, {});
        for (const id of Array.isArray(kept.cut) ? kept.cut : []) if (typeof id === 'string') this.#cut.add(id);
    }

    /** Tynn has said who the contacts are. Until then the list is empty because nobody knows, not because there is nobody. */
    known(): boolean {
        return this.#list !== null;
    }

    contacts(): readonly Contact[] {
        return (this.#list ?? []).filter((c) => !this.#cut.has(c.id));
    }

    mayWrite(id: string, ours: AgentRef, theirs: AgentRef): boolean {
        const contact = this.#find(id);
        return contact !== null && mayWrite(contact, ours, theirs);
    }

    /** This machine is another workstation now, or none. The cuts stay: Tynn may still have to hear them. */
    forget(): void {
        this.#whose += 1;
        if (this.#list === null) return;
        this.#list = null;
        this.#ports.onChange();
    }

    /** Reads the list. Asked for while a read is out, it reads once more after it, so an older answer never lands last. */
    refresh(): Promise<void> {
        if (this.#reading !== null) {
            this.#again = true;
            return this.#reading;
        }
        this.#reading = (async () => {
            do {
                this.#again = false;
                await this.#read();
            } while (this.#again);
        })().finally(() => { this.#reading = null; });
        return this.#reading;
    }

    knock(id: string, agent: AgentRef, to: AgentRef, note: string | null): Promise<ContactResult> {
        return this.#say(id, 'POST', '/knocks', { agent: agent.id, to: to.id, note });
    }

    answer(id: string, knock: string, yes: boolean, message: string | null): Promise<ContactResult> {
        return this.#say(id, 'POST', `/knocks/${enc(knock)}/answer`, { yes, message });
    }

    /** One connection, or with `knock` null the whole relationship. */
    pause(id: string, knock: string | null, paused: boolean): Promise<ContactResult> {
        return this.#say(id, 'PUT', knock === null ? '/pause' : `/knocks/${enc(knock)}/pause`, { paused });
    }

    /** Withdraws a Knock, closes a refusal or a missed one that was read, or ends a connection. */
    close(id: string, knock: string): Promise<ContactResult> {
        return this.#say(id, 'DELETE', `/knocks/${enc(knock)}`);
    }

    /** The agents here that the contact sees. */
    show(id: string, agents: readonly ContactAgent[]): Promise<ContactResult> {
        return this.#say(id, 'PUT', '/agents', { agents });
    }

    /** `told`: Tynn has heard it. If not, it is told again on every read. */
    async cut(id: string): Promise<{ readonly ok: true; readonly told: boolean }> {
        this.#cut.add(id);
        this.#ports.onChange();
        await this.#keep();
        return { ok: true, told: await this.#tellCut(id) };
    }

    #find(id: string): Contact | null {
        return this.contacts().find((c) => c.id === id) ?? null;
    }

    async #say(id: string, method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<ContactResult> {
        if (this.#find(id) === null) return { ok: false, reason: 'This contact is no longer there.' };
        let answer: TynnAnswer;
        try {
            answer = await this.#ports.host(method, `/${enc(id)}${path}`, body);
        } catch {
            return { ok: false, reason: 'Tynn could not be reached. Nothing was changed.' };
        }
        // Also after a refusal: it says that what is shown here is not how it is.
        await this.refresh();
        if (good(answer.status)) return { ok: true };
        const refusal = answer.body as { message?: unknown; next_at?: unknown } | null;
        const said = refusal?.message;
        const next = typeof refusal?.next_at === 'string' ? Date.parse(refusal.next_at) : NaN;
        return { ok: false, reason: typeof said === 'string' && said !== '' && answer.status !== 404 ? said : answer.status === 404 ? 'This is no longer there.' : `Tynn answered with HTTP ${answer.status}.`, ...(Number.isNaN(next) ? {} : { nextAt: next }) };
    }

    async #read(): Promise<void> {
        const whose = this.#whose;
        let answer: TynnAnswer;
        try {
            answer = await this.#ports.host('GET', '');
        } catch {
            return;
        }
        if (whose !== this.#whose) return;
        if (answer.status === 404) {
            // Tynn does not know this workstation (any more): what it said before counts for nothing.
            this.#list = null;
        } else {
            const list = good(answer.status) ? parseContacts(answer.body) : null;
            if (list === null) return;
            this.#list = list;
            this.#ports.onRead?.();
            await this.#settleCuts(list);
        }
        this.#ports.onChange();
    }

    async #settleCuts(list: readonly Contact[]): Promise<void> {
        const listed = new Set(list.map((c) => c.id));
        const over = [...this.#cut].filter((id) => !listed.has(id));
        for (const id of over) this.#cut.delete(id);
        if (over.length > 0) await this.#keep();
        for (const id of this.#cut) await this.#tellCut(id);
    }

    async #tellCut(id: string): Promise<boolean> {
        try {
            const { status } = await this.#ports.host('DELETE', `/${enc(id)}`);
            return good(status);
        } catch {
            return false;
        }
    }

    #keep(): Promise<void> {
        return writeJsonAtomic(this.#ports.file, { cut: [...this.#cut] });
    }
}
