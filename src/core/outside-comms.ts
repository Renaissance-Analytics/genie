import { readPeer } from './cross-station.js';

/**
 * OUTSIDE COMMUNICATIONS (Tynn #1111; the owner, 2026-11-25: "outside communications get their own event for sounds and flows
 * and there is a visual display in the genie header during the exchange on the right side. The right side of the header is
 * for host related data like machine name, and incoming activity").
 *
 * An outside message is mail an agent on ANOTHER of the person's workstations sent an agent here (P9 cross-station mail,
 * main/cross-station-host.ts → inbox-store `receiveFromStation`, which stores it with its `origin`). Pure: what such a
 * message is, as each of its three sights reads it.
 *  - THE SOUND: core/mail-actions.ts says it as `outsidemail` (core/alerts.ts, its own Notifications & sounds row).
 *  - THE FLOW TRIGGER: `genie/outside_mail` (core/flow-canvas.ts), fired by main/flow-scheduler.ts `outsideMail` with
 *    `outsideMailOf`'s props: {{in.from}}, {{in.to}}, {{in.text}}, {{in.station}}, {{in.sentAt}}.
 *  - THE HEADER: while an exchange goes on (OUTSIDE_EXCHANGE_MS since its last message), the title bar's right side — the
 *    host's side, beside the machine name — says who wrote from where, to whom (renderer/components/TitleBar.tsx).
 */

export const OUTSIDE_MAIL_KIND = 'genie/outside_mail';

/** How long after its last message an exchange is still "going on" in the header. */
export const OUTSIDE_EXCHANGE_MS = 60_000;
/** How many exchanges the window keeps (the header names the newest and counts the rest). */
const KEPT = 20;

/** What the `genie/outside_mail` trigger hands the steps after it. */
export interface OutsideMailProps {
    /** The message's id here. */
    readonly id: string;
    /** The sender as the person reads it: `name@workspace@station`. */
    readonly from: string;
    /** The recipient's name here. */
    readonly to: string;
    readonly toAgentId: string;
    /** The recipient's workspace: the flows that may fire are that workspace's. */
    readonly workspaceId: string;
    /** The sending workstation's name. */
    readonly station: string;
    readonly text: string;
    readonly sentAt: string;
}

/** A message as the inbox stores it: an outside one carries its `origin` (inbox-store.ts `InboxMessage`). */
export interface OutsideCandidate {
    readonly id: string;
    readonly from: string;
    readonly to: string;
    readonly text: string;
    readonly sentAt: string;
    readonly origin?: { readonly station: string; readonly stationName: string } | undefined;
}

/** A name another workstation gave, at most this long where it is shown: a label, never a document. */
const NAME_MAX = 40;
/** What a workstation is called when no name is known for it: never its internal id. */
export const UNNAMED_STATION = 'another workstation';

/** One short line of plain words: control characters and direction marks out, runs of spaces one, clipped. */
function word(text: string): string {
    const plain = text.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
    const chars = [...plain];
    return chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX - 1).join('')}…` : plain;
}

/**
 * The sending workstation as a person reads it. The inbox keeps the station's id for its name when Tynn could not say what
 * it is called (main/cross-station-host.ts), and an id is never shown.
 */
export function stationLabel(origin: { readonly station: string; readonly stationName: string }): string {
    const name = origin.stationName === origin.station ? '' : word(origin.stationName);
    return name === '' ? UNNAMED_STATION : name;
}

/** The sender as the person reads it, `name@workspace@station`; `null` for a message from here. */
export function outsideSender(message: Pick<OutsideCandidate, 'from' | 'origin'>): string | null {
    if (!message.origin) return null;
    const peer = readPeer(message.from);
    return peer ? `${word(peer.name)}@${word(peer.workspace)}@${stationLabel(message.origin)}` : null;
}

/** The trigger's props for an outside message to a known agent here; `null` for mail from here or to nobody known. */
export function outsideMailOf(message: OutsideCandidate, recipient: { name: string; workspaceId: string } | null): OutsideMailProps | null {
    const from = outsideSender(message);
    if (from === null || recipient === null || !message.origin) return null;
    return { id: message.id, from, to: recipient.name, toAgentId: message.to, workspaceId: recipient.workspaceId, station: stationLabel(message.origin), text: message.text, sentAt: message.sentAt };
}

/** A `genie/outside_mail` node's config, as the document holds it. */
export interface OutsideMailTriggerConfig {
    /** Mail to an agent in this workspace fires it (the node's own required field, as `genie/file_added`'s is). */
    readonly workspace?: string | undefined;
    /** Only mail to this agent (its name); empty = any agent in the workspace. */
    readonly agent?: string | undefined;
    /** Only mail whose sender (`name@workspace@station`) contains this, any case; empty = any sender. */
    readonly from?: string | undefined;
}

const words = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** The old names that still mean the two (Tynn #1277): the recipient's, and the sender's as `from` reads. */
export interface OutsideFormerly { readonly to: readonly string[]; readonly from: readonly string[] }
export const NEVER_RENAMED: OutsideFormerly = { to: [], from: [] };

/** Whether this trigger takes this message. */
export function matchesOutsideMailTrigger(config: OutsideMailTriggerConfig, mail: OutsideMailProps, formerly: OutsideFormerly = NEVER_RENAMED): boolean {
    if (mail.workspaceId !== config.workspace) return false;
    const agent = words(config.agent);
    if (agent !== '' && ![mail.to, ...formerly.to].some((name) => words(name) === agent)) return false;
    const from = words(config.from);
    return from === '' || [mail.from, ...formerly.from].some((sender) => sender.toLowerCase().includes(from));
}

/** What starts such a flow, in words: "an agent on another workstation writes to rhea in docs, from a sender with “betabox”". */
export function outsideMailWords(config: Readonly<Record<string, unknown>>): string {
    const said = (key: string): string => (typeof config[key] === 'string' ? (config[key] as string).trim() : '');
    return `an agent on another workstation writes to ${said('agent') || 'an agent'} in ${said('workspace')}${said('from') ? `, from a sender with “${said('from')}”` : ''}`;
}

/** How many message ids a window remembers having been told of. */
const TOLD_MAX = 500;

/** Whether this is the first time a window is told of message `id`: a signal heard again (a host reconnecting) is the same event. */
export function firstTold(told: Set<string>, id: string): boolean {
    if (told.has(id)) return false;
    told.add(id);
    if (told.size > TOLD_MAX) told.delete(told.values().next().value!);
    return true;
}

/** One exchange the header shows. */
export interface OutsideExchange {
    readonly id: string;
    /** `name@workspace@station`. */
    readonly from: string;
    /** The recipient's name here. */
    readonly to: string;
    readonly station: string;
    /** When it arrived here (epoch ms). */
    readonly at: number;
}

/** Keep a new message's exchange: the newest last, what has ended dropped, at most KEPT. */
export function addExchange(list: readonly OutsideExchange[], ex: OutsideExchange, now: number): readonly OutsideExchange[] {
    return [...liveExchanges(list, now).filter((e) => e.id !== ex.id), ex].slice(-KEPT);
}

/** The exchanges still going on at `now`, oldest first. */
export function liveExchanges(list: readonly OutsideExchange[], now: number): readonly OutsideExchange[] {
    return list.filter((e) => now - e.at <= OUTSIDE_EXCHANGE_MS);
}

/** When the oldest live exchange ends (for the one timer that redraws the header), or `null` with none. */
export function nextExchangeEnd(list: readonly OutsideExchange[], now: number): number | null {
    const live = liveExchanges(list, now);
    return live.length === 0 ? null : Math.min(...live.map((e) => e.at)) + OUTSIDE_EXCHANGE_MS;
}
