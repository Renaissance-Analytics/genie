import { listedIds, mayWrite, parseContacts, type AgentRef, type Contact, type ContactAgent } from '../core/contacts.js';
import { isTynnTooOld } from '../core/tynn-too-old.js';
import { technical, theirsToDo, TYNN_FAILED } from './tynn-unreached.js';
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
    /** Tynn answered with the list, asked for after the last `outdate`: before anybody is told of a change. */
    readonly onRead?: () => void;
    readonly log?: (line: string) => void;
}

/** `nextAt`: when it can be tried again, where Tynn said so. */
export type ContactResult = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly nextAt?: number };

const good = (status: number): boolean => status >= 200 && status < 300;
const enc = encodeURIComponent;

/** What Tynn said to a cut. */
type Heard = 'told' | 'not-there' | 'refused' | 'silent';

export class ContactBook {
    readonly #ports: ContactBookPorts;
    #list: readonly Contact[] | null = null;
    readonly #cut = new Set<string>();
    /** Cut in this run alone: neither the disk nor Tynn has it yet. */
    readonly #unsure = new Set<string>();
    /** Being cut now: whether that lasts is not known yet. */
    readonly #cutting = new Set<string>();
    /** The cuts on disk are not the ones here: writing them failed. */
    #unkept = false;
    #reading: Promise<boolean> | null = null;
    #again = false;
    /** Bumped when this machine becomes another workstation: an answer asked for before says nothing any more. */
    #whose = 0;
    /** Bumped by `outdate`. */
    #since = 0;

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

    /** For the person's list: with those whose cut would not outlast this run, so that they can be cut again. They may do nothing meanwhile. */
    listed(): readonly Contact[] {
        return (this.#list ?? []).filter((c) => !this.#cut.has(c.id) || this.#unsure.has(c.id));
    }

    /** Those of them whose cut was tried and did not last: Genie started again would have them back. */
    unsaved(): readonly string[] {
        return this.listed().filter((c) => this.#unsure.has(c.id) && !this.#cutting.has(c.id)).map((c) => c.id);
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

    /** Something may have been missed: only an answer asked for from now on says how things are. */
    outdate(): void {
        this.#since += 1;
    }

    /**
     * Reads the list. Asked for while a read is out, it reads once more after it, so an older answer never lands last. True:
     * Tynn answered with the list to a question asked after this call.
     */
    refresh(): Promise<boolean> {
        if (this.#reading !== null) {
            this.#again = true;
            return this.#reading;
        }
        this.#reading = (async () => {
            let answered: boolean;
            do {
                this.#again = false;
                answered = await this.#read();
            } while (this.#again);
            return answered;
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

    /** `told`: Tynn has heard it. If not, it is told again on every read. Rejects when only this run of Genie knows of it. */
    async cut(id: string): Promise<{ readonly ok: true; readonly told: boolean }> {
        this.#cut.add(id);
        this.#unsure.add(id);
        this.#cutting.add(id);
        this.#ports.onChange();
        let heard: Heard;
        try {
            await this.#keep();
            heard = await this.#tellCut(id);
            // A cut is over only when Tynn says so: its list, without this one.
            if (heard === 'not-there') {
                await this.refresh();
                heard = this.#cut.has(id) ? 'refused' : 'told';
            }
        } finally { this.#cutting.delete(id); }
        if (!this.#unsure.has(id)) return { ok: true, told: heard === 'told' };
        this.#ports.onChange();
        throw new Error(`This is cut only until Genie is started again: it could not be saved on this computer, and Tynn ${heard === 'silent' ? 'did not answer' : 'could not take it just now'}. Cut it again in a while.`);
    }

    /** The cut lasts: it leaves the list too. */
    #sure(...ids: string[]): void {
        if (ids.filter((id) => this.#unsure.delete(id)).length > 0) this.#ports.onChange();
    }

    #find(id: string): Contact | null {
        return this.contacts().find((c) => c.id === id) ?? null;
    }

    async #say(id: string, method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<ContactResult> {
        if (this.#find(id) === null) return { ok: false, reason: 'This contact is no longer there.' };
        let answer: TynnAnswer;
        try {
            answer = await this.#ports.host(method, `/${enc(id)}${path}`, body);
        } catch (error) {
            if (isTynnTooOld(error)) return { ok: false, reason: `${error.message} Nothing was changed.` };
            // Tynn may have taken it: only its answer is known to be lost.
            this.#ports.log?.(`contacts: no answer from Tynn to ${method}: ${technical(error)}`);
            await this.refresh();
            const todo = theirsToDo(error);
            return { ok: false, reason: `No answer came from Tynn. It may have been done all the same: look at your contacts, they are read again.${todo === null ? '' : ` ${todo}`}` };
        }
        // Also after a refusal: it says that what is shown here is not how it is.
        await this.refresh();
        if (good(answer.status)) return { ok: true };
        const refusal = answer.body as { message?: unknown; next_at?: unknown } | null;
        const said = refusal?.message;
        const worded = typeof said === 'string' && said !== '';
        if (!worded && answer.status !== 404) this.#ports.log?.(`contacts: Tynn answered ${method} with HTTP ${answer.status}`);
        const next = typeof refusal?.next_at === 'string' ? Date.parse(refusal.next_at) : NaN;
        return { ok: false, reason: answer.status === 404 ? 'This is no longer there.' : worded ? said : TYNN_FAILED, ...(Number.isNaN(next) ? {} : { nextAt: next }) };
    }

    async #read(): Promise<boolean> {
        const whose = this.#whose;
        let answer: TynnAnswer;
        let since: number;
        try {
            const asked = this.#ports.host('GET', '');
            // Read after asking: the call itself may find that something was missed, and it is the question that makes it good.
            since = this.#since;
            answer = await asked;
        } catch {
            return false;
        }
        if (whose !== this.#whose) return false;
        if (answer.status === 404) {
            // Tynn does not know this workstation (any more): what it said before counts for nothing.
            this.#list = null;
        } else {
            const list = good(answer.status) ? parseContacts(answer.body) : null;
            if (list === null) return false;
            this.#list = list;
            if (since === this.#since) this.#ports.onRead?.();
            await this.#settleCuts(listedIds(answer.body));
        }
        this.#ports.onChange();
        return this.#list !== null && since === this.#since;
    }

    /** A cut is done with once Tynn lists it no more. `null`: that cannot be said. */
    async #settleCuts(listed: ReadonlySet<string> | null): Promise<void> {
        const over = listed === null ? [] : [...this.#cut].filter((id) => !listed.has(id));
        for (const id of over) { this.#cut.delete(id); this.#unsure.delete(id); }
        if (over.length > 0 || this.#unkept) await this.#keep();
        // One that is being cut right now is told by whoever cuts it.
        for (const id of this.#cut) if (!this.#cutting.has(id)) await this.#tellCut(id);
    }

    async #tellCut(id: string): Promise<Heard> {
        try {
            const { status } = await this.#ports.host('DELETE', `/${enc(id)}`);
            if (!good(status)) return status === 404 ? 'not-there' : 'refused';
            this.#sure(id);
            return 'told';
        } catch {
            return 'silent';
        }
    }

    /** False when it could not be written: tried again at the next read. */
    async #keep(): Promise<boolean> {
        try {
            await writeJsonAtomic(this.#ports.file, { cut: [...this.#cut] });
            this.#unkept = false;
            this.#sure(...this.#unsure);
            return true;
        } catch (error) {
            this.#unkept = true;
            this.#ports.log?.(`contacts: a cut could not be written down: ${error instanceof Error ? error.message : String(error)}`);
            return false;
        }
    }
}
