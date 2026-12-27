import type { AgentRecord } from './identity.js';
import { peerParticipant, readPeer } from './cross-station.js';
import { SYSTEM_WORKSPACE } from './inbox.js';
import { isOsAgent } from './os-agent.js';

/**
 * AGENT MAIL OVER A CONTROL SHARE LINK — the rules (Tynn #1268). Another PERSON is connected to this workstation with a
 * share link; their agents may write to agents here, and get the answers, while that connection stands. Not the mail
 * between one owner's workstations (core/cross-station.ts), which waits and is retried: this goes once, over the
 * connection that is there, or not at all.
 *
 * - WHO: the person the grant proved, as `guest-<hash>`; the agent's own name beside it is only the visitor's word.
 * - TO WHOM: decided here, on the machine that receives, for every message, from the link and the agent's own setting.
 * - Deny by default: a scope this Genie does not know is closed.
 */
export const CAP_GUEST_MAIL = 'guest-mail';

const GUEST = /^guest-[A-Za-z0-9]+$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** What this host knows of a connection now. `guest`: the person its grant proved; null = it proved nobody. */
export interface GuestLink {
    readonly isOwner: boolean;
    readonly local: boolean;
    readonly readonly: boolean;
    readonly viewOnly: boolean;
    readonly locked: boolean;
    /** The one workspace the link gives; null = the whole workstation. */
    readonly workspaceId: string | null;
    readonly guest: string | null;
    /** The person here turned agent mail off for them. */
    readonly mailOff: boolean;
}

/** Why this connection carries no agent mail, in words, or null when it does. */
export function guestMailRefusal(link: GuestLink, hostName: string): string | null {
    if (link.local || link.isOwner) return 'this mail is for another person’s agents, over a share link';
    if (link.guest === null || !GUEST.test(link.guest)) return `this connection does not say who it is, so ${hostName} takes no agent mail from it`;
    if (link.readonly) return `this link gives read-only access to ${hostName}, so it carries no agent mail`;
    if (link.viewOnly) return `${hostName} set this connection to view only, so it carries no agent mail`;
    if (link.mailOff) return `agent mail is turned off for you on ${hostName}`;
    if (link.locked) return `changes are blocked on ${hostName}, so it takes no agent mail`;
    return null;
}

/** `closed`: why it takes no mail from this link, in words; null = it does. */
export interface GuestAgent { readonly id: string; readonly name: string; readonly workspace: string; readonly closed: string | null }

/** The agents here, as a visitor's agents may see them: those of the link's workspaces, each open or closed with the reason. */
export function guestAgents(records: readonly AgentRecord[], slugs: ReadonlyMap<string, string>, asleep: ReadonlySet<string>, workspaceId: string | null): GuestAgent[] {
    return records
        .filter((r) => !asleep.has(r.workspaceId) && (workspaceId === null || r.workspaceId === workspaceId))
        .map((r) => ({ id: r.id, name: r.name, workspace: isOsAgent(r) ? SYSTEM_WORKSPACE : slugs.get(r.workspaceId) ?? r.workspaceId, closed: closedTo(r, workspaceId) }));
}

function closedTo(r: AgentRecord, workspaceId: string | null): string | null {
    // It has full permissions, and what a stranger's agent writes is not the person's word.
    if (isOsAgent(r)) return 'takes no mail from other people';
    if (r.accessScope === 'all') return null;
    // A link to one workspace counts as in it; a link to the whole workstation is in none.
    if (r.accessScope === 'self') return workspaceId === null ? 'takes mail from its own workspace only' : null;
    return r.accessScope === 'specific' || Array.isArray(r.accessAgents) ? 'takes mail from chosen agents only' : 'takes no mail';
}

/** The sender as this host stores it; null when the visitor's words for its agent are not a plain name. */
export function guestSender(guest: string, name: string, workspace: string): `peer:${string}` | null {
    return GUEST.test(guest) && NAME.test(name) && NAME.test(workspace) ? peerParticipant(guest, name, workspace) : null;
}

export function readGuestSender(participant: string): { guest: string; name: string; workspace: string } | null {
    const p = readPeer(participant);
    return p && GUEST.test(p.station) ? { guest: p.station, name: p.name, workspace: p.workspace } : null;
}

/**
 * THE WIRE (core/remote-protocol.ts CONTROL_METHODS): said by the visitor's Genie, never by its window. `took` answers a
 * reply this host pushed on {@link GUEST_MAIL_EVENT}; `read` says which replies were read there.
 */
export const GUEST_MAIL_METHODS = ['guestmail.roster', 'guestmail.deliver', 'guestmail.took', 'guestmail.read'] as const;
export type GuestMailMethod = (typeof GUEST_MAIL_METHODS)[number];
export const GUEST_MAIL_EVENT = 'guest-mail';

export function isGuestMailMethod(method: string): method is GuestMailMethod {
    return (GUEST_MAIL_METHODS as readonly string[]).includes(method);
}

/** What this host pushes to the visitor's Genie: an agent's answer, or which of their messages were read here. */
export type GuestMailPush =
    | { readonly kind: 'mail'; readonly id: string; readonly from: { readonly name: string; readonly workspace: string }; readonly to: string; readonly text: string; readonly sentAt: string }
    | { readonly kind: 'read'; readonly reads: ReadonlyArray<{ readonly id: string; readonly readAt: string }> };

/** A stranger's words as one short plain line: control and direction characters out, clipped. */
export function oneLine(text: string, max: number): string {
    const chars = [...text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()];
    return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

// ---- the visitor's side ------------------------------------------------------------------------------------------------

const VISIT = /^visit-[A-Za-z0-9]+$/;

/** An agent of the machine visited, as this inbox names it: `station` is `visit-<hash>`, never one of the owner's workstations. */
export function visitPeer(station: string, name: unknown, workspace: unknown): `peer:${string}` | null {
    return VISIT.test(station) && typeof name === 'string' && NAME.test(name) && typeof workspace === 'string' && NAME.test(workspace) ? peerParticipant(station, name, workspace) : null;
}

export function readVisitPeer(participant: string): { station: string; name: string; workspace: string } | null {
    const p = readPeer(participant);
    return p && VISIT.test(p.station) ? p : null;
}

/**
 * The visited machine in an address, `<its name>.<mark>`: the mark keeps it apart from a workstation of the owner's with the
 * same name, so mail meant for one never goes to the other.
 */
export function visitWord(host: string, mark: string): string {
    const name = host.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 30).replace(/^-+|-+$/g, '');
    return `${name === '' ? 'workstation' : name}.${mark}`;
}

/** What the window that visits a machine shows of agent mail with it; no state at all where there is none to have. */
export interface VisitMail {
    readonly host: string;
    /** Why none goes over this connection, in words; null = it does. */
    readonly refusal: string | null;
    /** This computer's agents: `on` = the person ticked it for this connection; `closed` = why it cannot be. */
    readonly mine: ReadonlyArray<{ readonly id: string; readonly name: string; readonly workspace: string; readonly on: boolean; readonly closed: string | null }>;
    /** The agents there, each open or closed with the reason; null = that machine did not say. */
    readonly theirs: ReadonlyArray<{ readonly name: string; readonly workspace: string; readonly closed: string | null }> | null;
}

/** That machine's answer to `guestmail.roster`, read strictly: an agent it does not plainly say is open is closed. */
export function readGuestRoster(answer: unknown): NonNullable<VisitMail['theirs']> {
    const agents = (answer as { agents?: unknown } | null)?.agents;
    if (!Array.isArray(agents)) return [];
    return agents.slice(0, 500).flatMap((raw: unknown) => {
        const a = (raw ?? {}) as Record<string, unknown>;
        if (typeof a.name !== 'string' || !NAME.test(a.name) || typeof a.workspace !== 'string' || !NAME.test(a.workspace)) return [];
        const said = typeof a.closed === 'string' ? oneLine(a.closed, 120) : '';
        return [{ name: a.name, workspace: a.workspace, closed: a.closed === null ? null : said === '' ? 'takes no mail' : said }];
    });
}
