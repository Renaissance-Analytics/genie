import { agentOf, type Contact, type ContactAgent, type ContactRole } from './contacts.js';

/**
 * THE CONTACTS PAGE, as a window asks it of its own machine (Tynn #1555): who this workstation is in contact with, inviting
 * somebody, answering an invitation, and one relationship. Only for the machine Genie runs on; the person's others are on Tynn.
 */
export interface OwnAgentHere { readonly id: string; readonly name: string; readonly workspaceIds: readonly string[] }

export type InvitedAs = 'team' | 'service' | 'client';
export interface OpenInvitation {
    readonly id: string;
    readonly role: InvitedAs;
    readonly whole: boolean;
    readonly workspaces: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    readonly expiresAt: string;
}

export type ContactsTrouble =
    | { readonly kind: 'signed-out' }
    | { readonly kind: 'not-registered'; readonly why: string }
    | { readonly kind: 'removed' }
    /** `tooOld`: Tynn answers, but no longer this Genie. */
    | { readonly kind: 'offline'; readonly why: string; readonly tooOld?: true }
    /** A Tynn that cannot do contacts yet. */
    | { readonly kind: 'not-yet' };

export interface ContactsView {
    /** What this workstation is called. */
    readonly machine: string;
    /** `null`: nobody knows yet, which is not the same as nobody. */
    readonly contacts: readonly Contact[] | null;
    /** Ids of contacts that were cut here, where neither this computer could save it nor Tynn was told: cut until Genie starts again. */
    readonly unsaved: readonly string[];
    readonly invitations: readonly OpenInvitation[];
    /** `null`: they cannot be read now, which is not the same as none. */
    readonly agents: readonly OwnAgentHere[] | null;
    /** Why what is shown may be old, or cannot be changed now. */
    readonly trouble: ContactsTrouble | null;
}

/** What an invitation says before it is answered. */
export interface Offer {
    readonly person: string;
    /** The address of their account; `null` while nobody has confirmed it. Absent: this Tynn does not say (Tynn #1696). */
    readonly email?: string | null;
    readonly workstation: string;
    readonly youBecome: ContactRole;
    readonly theyBecome: ContactRole;
    /** Whose workstation is visited. */
    readonly on: 'yours' | 'theirs';
    readonly control: boolean;
    readonly whole: boolean;
    readonly workspaces: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    /** Whether who comes in is asked for each time, as the inviter set it. */
    readonly askEachVisit: boolean;
    readonly agents: readonly ContactAgent[];
    readonly expiresAt: string;
}

/** What may be used: the whole workstation, or the named workspaces. Neither is nothing, and is refused. */
export interface Reach { readonly whole: boolean; readonly workspaces: readonly string[] }
export interface InviteInput extends Reach { readonly role: InvitedAs; readonly askEachVisit: boolean; readonly agents: readonly string[] }
export interface AcceptInput extends Reach { readonly link: string; readonly on: Offer['on']; readonly askEachVisit: boolean; readonly agents: readonly string[] }
export type ContactChange = { readonly askEachVisit: boolean };

export type Refusal = { readonly ok: false; readonly reason: string };
export type ContactsAnswer = { readonly ok: true } | Refusal;
export type InviteAnswer = { readonly ok: true; readonly url: string } | Refusal;
export type OpenAnswer = { readonly ok: true; readonly offer: Offer } | Refusal;
export type CutAnswer = { readonly ok: true; readonly told: boolean } | Refusal;

export interface ContactsApi {
    /** `fresh`: Tynn is asked for the list again; else what this host knows now. */
    read(fresh: boolean): Promise<ContactsView>;
    invite(input: InviteInput): Promise<InviteAnswer>;
    withdraw(id: string): Promise<ContactsAnswer>;
    open(link: string): Promise<OpenAnswer>;
    accept(input: AcceptInput): Promise<ContactsAnswer>;
    decline(link: string): Promise<ContactsAnswer>;
    change(id: string, change: ContactChange): Promise<ContactsAnswer>;
    /** `agents` are ticked, `off` the person just took off. One that is neither was not listed, and stays for now. */
    show(id: string, agents: readonly string[], off: readonly string[]): Promise<ContactsAnswer>;
    cut(id: string): Promise<CutAnswer>;
}
export interface ContactsBridge extends ContactsApi { subscribe(onChange: () => void): () => void }

/** After the `#`, which a browser sends to nobody. */
export const invitationUrl = (host: string, token: string): string => `${host.replace(/\/+$/, '')}/contacts/invitation#${token}`;
/** The secret of an invitation, in its link or alone. */
export function invitationTokenOf(typed: string): string | null {
    return /(?:^|[#\s])([A-Za-z0-9]{64})(?=\s|$)/.exec(typed)?.[1] ?? null;
}

export const ROLE_WORD: Readonly<Record<ContactRole, string>> = { owner: 'Owner', team: 'Team Member', service: 'Service Member', client: 'Client' };
/** What somebody is to the other, when the other is this to them. */
export const MIRROR: Readonly<Record<ContactRole, ContactRole>> = { owner: 'team', team: 'owner', service: 'client', client: 'service' };
/** What may be used, in words: "the whole of Harbour PC", "Shop front and Atlas docs". */
export function usedWords(reach: { readonly whole: boolean; readonly workspaces: ReadonlyArray<{ readonly name: string }> }, machine: string): string {
    if (reach.whole) return `the whole of ${machine}`;
    const names = reach.workspaces.map((w) => w.name);
    return names.length < 2 ? names[0] ?? 'nothing' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

type Raw = Record<string, unknown>;
const raw = (v: unknown): Raw | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const ROLES: readonly unknown[] = ['owner', 'team', 'service', 'client'];
const INVITED: readonly unknown[] = ['team', 'service', 'client'];
export const isInvitedAs = (v: unknown): v is InvitedAs => INVITED.includes(v);

function named(v: unknown): Array<{ id: string; name: string }> | null {
    if (!Array.isArray(v)) return null;
    const all = v.map((w) => { const id = text(raw(w)?.['id']); return id === null ? null : { id, name: text(raw(w)?.['name']) ?? id }; });
    return all.every((w) => w !== null) ? all : null;
}

/** An offer, or null for one that cannot be read whole: what a person agrees to is never shown with a part left out. */
export function offerOf(v: unknown): Offer | null {
    const o = raw(v), from = raw(o?.['from']), rights = raw(o?.['rights']);
    const person = text(from?.['name']), workstation = text(from?.['workstation']), workspaces = named(rights?.['workspaces']), expiresAt = text(o?.['expires_at']);
    if (o === null || from === null || rights === null || person === null || workstation === null || workspaces === null || expiresAt === null) return null;
    const email = from['email'] === undefined ? undefined : from['email'] === null ? null : text(from['email']) ?? false;
    if (email === false) return null;
    const { on, capability, whole } = rights;
    if (!ROLES.includes(o['you_become']) || !ROLES.includes(o['they_become']) || (on !== 'yours' && on !== 'theirs') || (capability !== 'control' && capability !== 'readonly') || typeof whole !== 'boolean') return null;
    const agents = Array.isArray(o['agents']) ? o['agents'].map(agentOf).filter((a) => a !== null) : [];
    return { person, ...(email === undefined ? {} : { email }), workstation, youBecome: o['you_become'] as ContactRole, theyBecome: o['they_become'] as ContactRole, on, control: capability === 'control', whole, workspaces, askEachVisit: rights['asked_each_visit'] !== false, agents, expiresAt };
}

function invitationOf(v: unknown): OpenInvitation | null {
    const i = raw(v), rights = raw(i?.['rights']), id = text(i?.['id']);
    if (i === null || id === null || !isInvitedAs(i['role'])) return null;
    return { id, role: i['role'], whole: rights?.['whole'] === true, workspaces: named(rights?.['workspaces']) ?? [], expiresAt: text(i['expires_at']) ?? '' };
}

/** The invitations that wait, or null when it is no answer. */
export function invitationsOf(body: unknown): OpenInvitation[] | null {
    const list = raw(body)?.['invitations'];
    return Array.isArray(list) ? list.map(invitationOf).filter((i) => i !== null) : null;
}
