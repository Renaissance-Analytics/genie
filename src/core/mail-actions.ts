import type { Participant } from './inbox.js';
import { mailAction } from './agent-actions.js';
import { outsideSender, stationLabel } from './outside-comms.js';

/**
 * MAIL BETWEEN AGENTS, AS THE WINDOWS HEAR IT (genie#1209, Tynn #766 C2a; moved to genie-host in Tynn #998, 2g-4b1): what
 * one message sent, or one reader's read receipts, says to every window as `genie:action`. genie-host keeps the inbox, so
 * it says them (a `mail` tool signal); main only checks what it was sent and passes it on.
 */
export type MailActionSignal =
    | { readonly agentId: string; readonly kind: 'mail-sent'; readonly to: string; readonly id: string }
    | { readonly agentId: string; readonly kind: 'mail-read'; readonly ids: readonly string[] }
    | { readonly agentId: string; readonly kind: 'agentmail' }
    /**
     * OUTSIDE MAIL (Tynn #1111): an agent on another workstation wrote to `agentId` here — said on its RECIPIENT (the sender
     * has no row here), naming the sender as `name@workspace@station` and the station. Its own sound row, never agentmail.
     * `person`: it is another PERSON's agent (Tynn #1268), not one on the owner's other workstation.
     */
    | { readonly agentId: string; readonly kind: 'outsidemail'; readonly id: string; readonly from: string; readonly station: string; readonly person?: true };

export function mailSignalsOfSend(to: string, message: { readonly id: string; readonly from: Participant; readonly to: Participant; readonly origin?: { readonly station: string; readonly stationName: string; readonly person?: true } | undefined }): MailActionSignal[] {
    const sent: MailActionSignal = { agentId: message.from, kind: 'mail-sent', to, id: message.id };
    const from = outsideSender(message);
    if (from !== null && message.origin) return [sent, { agentId: message.to, kind: 'outsidemail', id: message.id, from, station: stationLabel(message.origin), ...(message.origin.person ? { person: true as const } : {}) }];
    const own = mailAction(message);
    return [sent, ...(own ? [own] : [])];
}
export function mailSignalsOfRead(reader: string, ids: readonly string[] | null | undefined): MailActionSignal[] {
    return ids && ids.length > 0 ? [{ agentId: reader, kind: 'mail-read', ids: [...ids] }] : [];
}
/** What genie-host sent, or null when it does not read as one. */
export function readMailSignal(raw: unknown): MailActionSignal | null {
    const r = raw as { agentId?: unknown; kind?: unknown; to?: unknown; id?: unknown; ids?: unknown } | null;
    if (!r || typeof r !== 'object' || typeof r.agentId !== 'string') return null;
    if (r.kind === 'mail-sent') return typeof r.to === 'string' && typeof r.id === 'string' ? { agentId: r.agentId, kind: 'mail-sent', to: r.to, id: r.id } : null;
    if (r.kind === 'mail-read') return Array.isArray(r.ids) && r.ids.every((i) => typeof i === 'string') ? { agentId: r.agentId, kind: 'mail-read', ids: [...r.ids] as string[] } : null;
    if (r.kind === 'agentmail') return { agentId: r.agentId, kind: 'agentmail' };
    if (r.kind === 'outsidemail') {
        const o = raw as { id?: unknown; from?: unknown; station?: unknown; person?: unknown };
        return typeof o.id === 'string' && typeof o.from === 'string' && typeof o.station === 'string' ? { agentId: r.agentId, kind: 'outsidemail', id: o.id, from: o.from, station: o.station, ...(o.person === true ? { person: true as const } : {}) } : null;
    }
    return null;
}
