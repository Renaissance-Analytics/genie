import { contactsPage, type ContactsPagePorts } from '../../src/main/contacts-page.js';
import { parseContacts, type Contact, type OwnAgent } from '../../src/core/contacts.js';
import type { ContactsBridge } from '../../src/core/contacts-page.js';

/**
 * A stand-in for Tynn's invitations that refuses what Tynn refuses (tynn.ai: ThisWorkstationRelationshipsController,
 * WorkstationRelationships#agreed): an invitation is kept exactly as it was sent, and nobody accepts more than it offers.
 */
type Body = Record<string, unknown>;
interface Invitation { readonly from: string; readonly role: string; readonly whole: boolean; readonly workspaces: readonly string[]; readonly ask: boolean; readonly agents: unknown; open: boolean }
export interface Machine { readonly person: string; readonly email?: string | null; readonly name: string; readonly workspaces: ReadonlyArray<{ readonly id: string; readonly name: string }>; readonly agents: readonly OwnAgent[] }

const OTHER: Readonly<Record<string, string>> = { team: 'owner', service: 'client', client: 'service' };
const AT = '/api/v1/this-workstation/relationships';
const refused = (status: number, error: string, message: string) => ({ status, body: { error, message } });

export class TynnRelationships {
    readonly #machines = new Map<string, Machine>();
    readonly #invitations = new Map<string, Invitation>();
    readonly #relationships: Array<{ id: string; invitation: Invitation; to: string; whole: boolean; workspaces: readonly string[]; ask: boolean; agents: unknown }> = [];
    /** Every call, as it came. */
    readonly asked: Array<{ readonly by: string; readonly call: string; readonly body: Body | undefined }> = [];

    /** A Genie on this machine: the real half of its host, asked by its window. */
    genie(id: string, machine: Machine): ContactsBridge {
        const told = new Set<() => void>();
        this.#machines.set(id, machine);
        const list = (): readonly Contact[] => parseContacts({ relationships: this.#relationships.filter((r) => r.to === id || r.invitation.from === id).map((r) => this.#seen(id, r)) })!;
        const ports: ContactsPagePorts = {
            ready: async () => {},
            account: () => ({ host: () => 'https://tynn.example', signedIn: () => true, tooOld: () => null, request: async (path, init) => {
                const said = this.#answer(id, `${init.method} ${path.slice(AT.length)}`, init.body === undefined ? undefined : JSON.parse(JSON.stringify(init.body)) as Body);
                return { ok: said.status < 300, status: said.status, json: async () => JSON.parse(JSON.stringify(said.body)) as unknown };
            } }),
            workstation: () => ({ registered: true, workstationId: id }),
            machine: () => machine.name,
            contacts: () => ({ book: { known: () => true, listed: list, unsaved: () => [], refresh: async () => true, cut: async () => ({ ok: true, told: true }) }, show: async () => ({ ok: true }) }),
            agents: () => machine.agents,
            onChange: () => { for (const tell of told) tell(); },
            log: () => {},
        };
        return { ...contactsPage(ports), subscribe: (tell) => { told.add(tell); return () => { told.delete(tell); }; } };
    }

    /** A Client invited without a word of what is asked for. Its secret. */
    older(from: string): string {
        return (this.#answer(from, 'POST ', { role: 'client', agents: [] }).body as { token: string }).token;
    }

    #rights(on: string, host: Machine, role: string, whole: boolean, workspaces: readonly string[], ask: boolean) {
        return { on, capability: role === 'team' ? 'readonly' : 'control', whole, workspaces: workspaces.map((w) => ({ id: w, name: host.workspaces.find((x) => x.id === w)?.name ?? w })), asked_each_visit: ask };
    }

    #seen(id: string, r: { id: string; invitation: Invitation; to: string; whole: boolean; workspaces: readonly string[]; ask: boolean; agents: unknown }) {
        const inviting = r.invitation.from === id, otherId = inviting ? r.to : r.invitation.from, other = this.#machines.get(otherId)!;
        const host = r.invitation.role === 'client' ? r.to : r.invitation.from;
        return {
            id: r.id, contact: { role: inviting ? r.invitation.role : OTHER[r.invitation.role], name: other.person, email: other.email ?? '', workstation_id: otherId, workstation: other.name, agents: inviting ? r.agents : r.invitation.agents, status: 'online' },
            agents: inviting ? r.invitation.agents : r.agents, rights: this.#rights(host === id ? 'yours' : 'theirs', this.#machines.get(host)!, r.invitation.role, r.whole, r.workspaces, r.ask),
            asked_each_visit: r.ask, stands: true, paused: null, knocks: [],
        };
    }

    #answer(by: string, call: string, body: Body = {}): { status: number; body: unknown } {
        this.asked.push({ by, call, body });
        const whole = body['whole'] === true, workspaces = (body['workspaces'] ?? []) as string[], own = this.#machines.get(by)!;
        if (call === 'GET ') return { status: 200, body: { relationships: [], invitations: [...this.#invitations].filter(([, i]) => i.from === by && i.open).map(([token, i]) => ({ id: token.slice(-6), role: i.role, rights: this.#rights(i.role === 'client' ? 'theirs' : 'yours', own, i.role, i.whole, i.workspaces, i.ask), expires_at: '2027-01-05T10:00:00Z' })) } };
        if (whole && workspaces.length > 0) return refused(422, 'say_what', 'Choose the whole workstation or some workspaces, not both.');
        if (call === 'POST ') {
            const role = body['role'] as string;
            if (role !== 'client' && !whole && workspaces.length === 0) return refused(422, 'say_what', 'Choose what they may use of your workstation.');
            if (role === 'client' && ('ask_each_visit' in body || workspaces.length > 0)) return refused(422, 'not_yours', 'A Client says these for their own workstation.');
            const token = String(this.#invitations.size + 1).padStart(64, 'x');
            this.#invitations.set(token, { from: by, role, whole, workspaces, ask: body['ask_each_visit'] === true, agents: body['agents'], open: true });
            return { status: 201, body: { invitation: {}, token } };
        }
        const i = this.#invitations.get(body['token'] as string);
        if (i === undefined || !i.open) return refused(404, 'invitation_not_found', 'This invitation does not work. Ask the person who sent it for a new one.');
        const from = this.#machines.get(i.from)!, visits = i.role !== 'client';
        if (call === 'POST /open') return { status: 200, body: { invitation: {
            from: { name: from.person, workstation: from.name, ...('email' in from ? { email: from.email } : {}) }, you_become: i.role, they_become: OTHER[i.role],
            rights: this.#rights(visits ? 'theirs' : 'yours', from, i.role, i.whole, i.workspaces, i.ask), agents: i.agents, expires_at: '2027-01-05T10:00:00Z',
        } } };
        if (call === 'POST /decline') { i.open = false; return { status: 200, body: { declined: true } }; }
        if (call !== 'POST /accept') return refused(404, 'not_found', 'This is no longer there.');
        if ('ask_each_visit' in body && visits) return refused(422, 'not_yours', 'Whether you are asked at each visit is said by the person whose workstation it is.');
        if (!whole && workspaces.length === 0) return refused(422, 'say_what', 'Choose what they may use of your workstation.');
        // Never more than was offered; which workspaces a Client gives is theirs to say.
        if ((whole && !i.whole) || (visits && !i.whole && workspaces.some((w) => !i.workspaces.includes(w)))) return refused(422, 'more_than_offered', 'That is more than was offered.');
        i.open = false;
        this.#relationships.push({ id: `rel_${this.#relationships.length + 1}`, invitation: i, to: by, whole, workspaces, ask: visits ? i.ask : body['ask_each_visit'] === true, agents: body['agents'] });
        return { status: 201, body: { relationship: {} } };
    }
}
