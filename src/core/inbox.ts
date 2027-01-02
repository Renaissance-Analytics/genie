import type { AgentId, AgentRecord } from './identity.js';
import type { LiveSession } from './roster.js';
import { isOsAgent } from './os-agent.js';
import { isChosen } from './agent-access.js';
import { afterStopOf } from './provider-stops.js';

/** Metadata-only ownership cache. Its stable set is also the version for a filtered mail view. */
export class WorkspaceMailVisibility {
    #agents: readonly AgentRecord[] | null = null;
    #workspaces: readonly { id: string; asleep?: boolean }[] | null = null;
    #hidden: ReadonlySet<string> = new Set();

    read(agents: readonly AgentRecord[], workspaces: readonly { id: string; asleep?: boolean }[]): ReadonlySet<string> {
        if (agents !== this.#agents || workspaces !== this.#workspaces) {
            const asleep = new Set(workspaces.filter((w) => w.asleep === true).map((w) => w.id));
            this.#hidden = new Set(agents.filter((a) => asleep.has(a.workspaceId)).map((a) => a.id as string));
            this.#agents = agents;
            this.#workspaces = workspaces;
        }
        return this.#hidden;
    }
}

/**
 * AGENTINBOX — the pure half (§6.4). Addressing, reachability, attachment rules.
 *
 * Local, durable agent-to-agent messaging, with the human as a first-class participant. This
 * file decides WHO a message is for and WHETHER it may be sent; `main/inbox-store.ts` keeps it.
 * Nothing here is ever pasted into a terminal: the transport is Genie's MCP tool surface, and
 * a message a terminal could see is a message a prompt could forge.
 */

/**
 * A party to a message: an agent by its one id, the person, an agent on another of the owner's workstations
 * (`peer:<station>:<name>@<workspace>`, core/cross-station.ts), or — as a SENDER only — an app (`app:<kind>:<id>`,
 * core/app-inbox.ts): a Genie-hosted site, a kept process or a script key. An app is never a recipient.
 */
export type Participant = AgentId | typeof HUMAN | `app:${string}` | `peer:${string}`;

/**
 * The human's address. A constant rather than a minted id because there is exactly one person
 * per Genie and every surface — the Deck's `unread-dm` source, the chat flyout — needs to find
 * their mail without a lookup.
 */
export const HUMAN = 'human' as const;

/** Read-only availability, late-bound so a provider pause or recovery applies to the next message. */
export type InboxSessionProbe = (agentId: AgentId) => (Pick<LiveSession, 'limit' | 'accountPaused' | 'providerStop'> & { /** The person stopped it (Tynn #1771). */ readonly stoppedByPerson?: true }) | null;

/** What is known of an agent nobody started yet (Tynn #1804): that it waits after its provider's stops is on its record. */
export function inboxSessionOf(record: Parameters<typeof afterStopOf>[0] | null, live: ReturnType<InboxSessionProbe>): ReturnType<InboxSessionProbe> {
    if (live !== null || !record?.providerStop || afterStopOf(record, null) !== 'waits') return live;
    return { providerStop: { code: record.providerStop.code, words: '', count: record.providerStop.count, next: 'waits' } };
}

/** A reported provider pause, never inferred from being idle, busy, stopped or signed out. */
export function inboxAgentPaused(session: ReturnType<InboxSessionProbe>): boolean {
    const state = session?.limit?.state;
    return session?.accountPaused != null || session?.providerStop?.next === 'waits' || state === 'paused' || state === 'retrying' || state === 'needs-person';
}

/** Only public availability is reported; provider and account diagnostics stay out of the reply. */
export function pausedAgentReply(session: ReturnType<InboxSessionProbe>): string | null {
    if (session?.stoppedByPerson === true) {
        return 'Automatic reply from Genie: the person stopped this agent, so it cannot respond now. '
            + 'Your message is kept, and it gets it when the person starts it again. Do not wait for it. If you are blocked, ask your user for guidance.';
    }
    if (session?.providerStop?.next === 'waits') {
        return 'Automatic reply from Genie: this agent was stopped by its provider twice in a row, and it waits for the person. '
            + 'Your message is kept, and it gets it when the person brings it on again. Do not wait for it. If you are blocked, ask your user for guidance.';
    }
    if (!inboxAgentPaused(session)) return null;
    return 'Automatic reply from Genie: this agent is paused and cannot respond right now. '
        + 'Your message has been saved for them. If you are blocked, ask your user for guidance.';
}

export interface Address {
    /** The workspace as written: its slug, its id, `system` for the OS agent — or `null` when only a name was given. */
    readonly workspace: string | null;
    /** Only the OLD forms carry one (`{provider}:{name}`, `{workspace}:{provider}:{name}`); `name@workspace` never does. */
    readonly provider: string | null;
    readonly name: string;
}

const SEGMENT = /^[A-Za-z0-9._-]+$/;
/** The OS agent's workspace, as an address says it (the owner, 2026-10-26: "the Genie OSA should be genie@system"). */
export const SYSTEM_WORKSPACE = 'system';

/**
 * `name@workspace` or a bare `name` (the owner, 2026-10-26: "agent@workspace for inbox registration, display and
 * targeting"); the old `{provider}:{name}` and `{workspace}:{provider}:{name}` still parse, so mail and flows written
 * before keep reaching their agent. Anything else is `null`.
 */
export function parseAddress(text: string): Address | null {
    if (text.includes('@')) {
        const parts = text.split('@');
        if (parts.length !== 2 || !parts.every((p) => SEGMENT.test(p))) return null;
        return { workspace: parts[1]!, provider: null, name: parts[0]! };
    }
    const parts = text.split(':');
    if (!parts.every((p) => SEGMENT.test(p))) return null;
    if (parts.length === 1) return { workspace: null, provider: null, name: parts[0]! };
    if (parts.length === 2) return { workspace: null, provider: parts[0]!, name: parts[1]! };
    if (parts.length === 3) return { workspace: parts[0]!, provider: parts[1]!, name: parts[2]! };
    return null;
}

/** The workspace an agent's address names: `system` for the OS agent, else its slug (core/address.ts slugsFor), else its id. */
function workspaceWord(record: AgentRecord, slugs: ReadonlyMap<string, string>): string {
    return isOsAgent(record) ? SYSTEM_WORKSPACE : slugs.get(record.workspaceId) ?? record.workspaceId;
}

/** An agent's address: `name@workspace`. No provider — names are unique in a workspace, whoever runs them. */
/**
 * A PARTICIPANT NOBODY CAN NAME, IN WORDS (Tynn #621): an id is never shown to the person. Used wherever a sender or
 * recipient is no longer among the agents Genie knows.
 */
export const UNNAMED_AGENT = 'an agent no longer in Genie';

export function agentAddress(record: AgentRecord, slugs: ReadonlyMap<string, string>): string {
    return `${record.name}@${workspaceWord(record, slugs)}`;
}

export type Resolution =
    | { kind: 'one'; id: AgentId }
    | { kind: 'human' }
    /** Two agents share a bare name (or an old short form). Every `name@workspace` is named so the sender can pick. */
    | { kind: 'ambiguous'; forms: readonly string[] }
    | { kind: 'none' };

/** A known hibernated target is refused, without advertising it in the reachable roster. No folder reads. */
export function hibernatedRecipientRefusal(text: string, records: readonly AgentRecord[], asleep: ReadonlySet<string>, slugs: ReadonlyMap<string, string>, workspaceScope?: string): string | null {
    const scoped = records.filter((r) => workspaceScope === undefined || r.workspaceId === workspaceScope);
    // As `resolveAddress` is asked for a letter: nobody awake answers to a hibernated one's name, so what is said is that it sleeps.
    const taken = new Set([...slugs].filter(([id]) => asleep.has(id)).map(([, slug]) => slug));
    if (resolveAddress(text, scoped.filter((r) => !asleep.has(r.workspaceId)), Object.assign(new Map(slugs), { taken })).kind !== 'none') return null;
    const hidden = scoped.filter((r) => asleep.has(r.workspaceId));
    const target = resolveAddress(text, hidden, slugs);
    if (target.kind === 'one') return `${hidden.find((r) => r.id === target.id)!.name}'s workspace is hibernated; redock it first`;
    if (target.kind === 'ambiguous') return `${parseAddress(text)!.name}'s workspace is hibernated; redock it first`;
    return null;
}

/**
 * Resolve an address against the roster.
 *
 * An ambiguous name is reported, never guessed: v1 routed `claude:review` to whichever agent registered first, and a
 * message meant for one workspace's reviewer landed in another's. A workspace is matched by its slug or its id, but not by an id
 * that is a hibernated one's slug (`taken`, core/address.ts AwakeSlugs): the slug is what an address shows, so the letter is that one's.
 */
export function resolveAddress(text: string, roster: readonly AgentRecord[], slugs: ReadonlyMap<string, string> & { readonly taken?: ReadonlySet<string> } = new Map()): Resolution {
    if (text === HUMAN || text === 'you') return { kind: 'human' };
    // The `from` on mail is the sender's id, so the id is an address too: an answer goes back to
    // exactly who wrote, with no name to look up. Resolving is not permission — `reachable` still decides.
    const byId = roster.find((r) => r.id === text);
    if (byId) return { kind: 'one', id: byId.id };
    const address = parseAddress(text);
    if (address === null) return { kind: 'none' };
    const name = address.name.toLowerCase();
    const matches = roster.filter(
        (r) =>
            r.name.toLowerCase() === name &&
            (address.provider === null || r.provider === address.provider) &&
            (address.workspace === null || (r.workspaceId === address.workspace && !slugs.taken?.has(address.workspace)) || workspaceWord(r, slugs) === address.workspace),
    );
    if (matches.length === 0) return { kind: 'none' };
    if (matches.length === 1) return { kind: 'one', id: matches[0]!.id };
    return { kind: 'ambiguous', forms: matches.map((r) => agentAddress(r, slugs)) };
}

/** How many agents may run in a workspace at once (§6.1 caps); the default when the value is not a number Genie offers. */
export function agentCapFrom(values: Readonly<Record<string, unknown>>): number {
    const n = Number(values.agent_cap);
    return [1, 2, 4, 8, 16].includes(n) ? n : 8;
}

export interface ReachableOptions {
    /** For an agent whose own scope is `specific`: the workspace ids it allows. */
    readonly agentWorkspaces?: readonly string[];
    /** Ops projects (§6.1): true when `fromWorkspace` governs `toWorkspace` — the governor then counts as the child's own workspace. */
    readonly governs?: (fromWorkspace: string, toWorkspace: string) => boolean;
    /** Whether `writer` has ever messaged `reader` (the durable mail, never a cache). An agent that wrote to you can be answered. */
    readonly wroteTo?: (writer: AgentId, reader: AgentId) => boolean;
}

function scopeAllows(
    scope: AgentRecord['accessScope'],
    fromWorkspace: string,
    toWorkspace: string,
    allowed: readonly string[],
): boolean {
    switch (scope) {
        case 'none':
            return false;
        case 'self':
            return fromWorkspace === toWorkspace;
        case 'specific':
            return fromWorkspace === toWorkspace || allowed.includes(fromWorkspace);
        case 'all':
            return true;
    }
}

/**
 * Whether `from` may message `to`. **Permission, not liveness** — a reachable agent may be
 * asleep, and an unreachable one may be running; `reachable` says nothing about either.
 *
 * The target agent's own `accessScope` decides. The human reaches everyone and everyone reaches the human — DND
 * is a reply, not a wall.
 *
 * **An agent that wrote to you can always be answered** (Genie 1's contract: "when one messages
 * you first, you may reply in that durable thread"; the owner: an agent "is visible to any agents
 * that it talks to"). The scope guards who may OPEN a conversation with an agent; the agent that
 * opened one gave its permission by sending. Direction is the rule — writing to someone earns the
 * writer nothing — and it lets nobody else in: the scope still decides for every other sender.
 */
export function reachable(
    from: AgentRecord | typeof HUMAN,
    to: AgentRecord | typeof HUMAN,
    options: ReachableOptions = {},
): boolean {
    if (from === HUMAN || to === HUMAN) return true;
    // The OS agent is the person's coordinator: every agent may reach it, and its own access is unrestricted.
    if (isOsAgent(from) || isOsAgent(to)) return true;
    if (options.wroteTo?.(to.id, from.id) === true) return true;
    // Chosen agents (Tynn #526): named on the recipient, let in whatever its scope says.
    if (isChosen(to, from.id)) return true;
    if (to.accessScope === 'none') return false;

    // A governor (§6.1) stands where the child's own workspace stands; the reverse is not implied.
    const fromWorkspace = options.governs?.(from.workspaceId, to.workspaceId) === true ? to.workspaceId : from.workspaceId;
    return scopeAllows(to.accessScope, fromWorkspace, to.workspaceId, options.agentWorkspaces ?? []);
}

const MB = 1024 * 1024;

export const ATTACHMENT_LIMITS = {
    perFileBytes: 25 * MB,
    perMessageBytes: 40 * MB,
    files: 10,
} as const;

/**
 * Natively-executable names, refused at both ends.
 *
 * Deliberately NOT `.sh`, `.js`, `.py`: those are the files agents most often share and none
 * runs on a double-click. The list is what an OS will execute as-is.
 */
const EXECUTABLE_EXTENSIONS = new Set([
    'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'ps1', 'psm1', 'vbs', 'vbe', 'wsf', 'wsh',
    'msc', 'jar', 'dll', 'app', 'dmg', 'pkg', 'deb', 'rpm', 'appimage', 'run',
]);

export function isExecutableName(name: string): boolean {
    const dot = name.lastIndexOf('.');
    if (dot < 0) return false;
    return EXECUTABLE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** The reason a set of attachments is refused, or `null` when it is within every rule. */
export function attachmentRefusal(files: readonly { name: string; size: number }[]): string | null {
    if (files.length > ATTACHMENT_LIMITS.files) {
        return `${files.length} attachments; the limit is ${ATTACHMENT_LIMITS.files} files per message`;
    }
    let total = 0;
    for (const f of files) {
        if (isExecutableName(f.name)) return `${f.name} is a natively executable file and is refused`;
        if (f.size > ATTACHMENT_LIMITS.perFileBytes) {
            return `${f.name} is ${(f.size / MB).toFixed(1)} MB; the limit is 25 MB per file`;
        }
        total += f.size;
    }
    if (total > ATTACHMENT_LIMITS.perMessageBytes) {
        return `attachments total ${(total / MB).toFixed(1)} MB; the limit is 40 MB per message`;
    }
    return null;
}
