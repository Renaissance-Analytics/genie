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

/** The sender as the person reads it, `name@workspace@station`; `null` for a message from here. */
export function outsideSender(message: Pick<OutsideCandidate, 'from' | 'origin'>): string | null {
    if (!message.origin) return null;
    const peer = readPeer(message.from);
    return peer ? `${peer.name}@${peer.workspace}@${message.origin.stationName}` : null;
}

/** The trigger's props for an outside message to a known agent here; `null` for mail from here or to nobody known. */
export function outsideMailOf(message: OutsideCandidate, recipient: { name: string; workspaceId: string } | null): OutsideMailProps | null {
    const from = outsideSender(message);
    if (from === null || recipient === null || !message.origin) return null;
    return { id: message.id, from, to: recipient.name, toAgentId: message.to, workspaceId: recipient.workspaceId, station: message.origin.stationName, text: message.text, sentAt: message.sentAt };
}

/** A `genie/outside_mail` node's config, as the document holds it. */
export interface OutsideMailTriggerConfig {
    /** The flow's workspace: the trigger fires for mail to an agent there. */
    readonly workspace?: string | undefined;
    /** Only mail to this agent (its name); empty = any agent in the workspace. */
    readonly agent?: string | undefined;
    /** Only mail whose sender (`name@workspace@station`) contains this, any case; empty = any sender. */
    readonly from?: string | undefined;
}

const words = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/** Whether a flow of `flowWorkspaceId` with this trigger takes this message. */
export function matchesOutsideMailTrigger(config: OutsideMailTriggerConfig, flowWorkspaceId: string, mail: OutsideMailProps): boolean {
    if (mail.workspaceId !== flowWorkspaceId) return false;
    const agent = words(config.agent);
    if (agent !== '' && agent !== mail.to.toLowerCase()) return false;
    const from = words(config.from);
    return from === '' || mail.from.toLowerCase().includes(from);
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
