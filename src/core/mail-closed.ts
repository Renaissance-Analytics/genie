import type { DeckItem } from './deck.js';

/**
 * THE AGENTS’ MAIL CANNOT BE OPENED (Tynn #1257; main/inbox-store.ts asks for it again by itself). Pure. Genie runs without it, so this
 * is the one place that says why agents hear nothing: it waits on the person and stays until the mail is open.
 */
export const MAIL_CLOSED_DECK_ID = 'mail-closed';

export function mailClosedDeckItem(closed: { readonly why: string; readonly since: number }): DeckItem {
    return {
        id: MAIL_CLOSED_DECK_ID,
        source: 'genie',
        notice: 'action',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: 'The agents’ mail cannot be opened',
        blocking: false,
        priority: 'high',
        at: closed.since,
        answer: { kind: 'inline', options: [{ id: 'open', label: 'Try again', tone: 'ok' }] },
        forwardedFrom: null,
        detail: `Reason: ${closed.why}.\nUntil it opens, agents get no messages and cannot send any. What they already have is not lost. Genie also tries again by itself.`,
    };
}
