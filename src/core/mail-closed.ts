import type { DeckItem } from './deck.js';

/**
 * THE AGENTS’ MAIL CANNOT BE OPENED (Tynn #1257; main/inbox-store.ts asks for it again by itself). Pure. Genie runs without it, so this
 * is the one place that says why agents hear nothing: it waits on the person and stays until the mail is open.
 */
export const MAIL_CLOSED_DECK_ID = 'mail-closed';
export const MAIL_EMPTY_OPTION = 'empty';

export interface MailClosed {
    /** For the person: no file name, no program's own words. */
    readonly why: string;
    readonly since: number;
    /** Set when the file could be read and is no mail: asking again cannot help. Which file that was. */
    readonly damaged?: string;
}

/** What everybody is told who asks the mailbox for something meanwhile. */
export const mailClosedWords = (why: string): string => `the agents’ mail cannot be opened now: ${why}; nothing was sent, read or changed, and Genie tries again by itself`;

export function mailClosedDeckItem(closed: MailClosed): DeckItem {
    const damaged = closed.damaged !== undefined;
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
        answer: { kind: 'inline', options: [{ id: 'open', label: 'Try again', tone: 'ok' }, ...(damaged ? [{ id: MAIL_EMPTY_OPTION, label: 'Start with an empty mailbox', tone: 'neutral' as const }] : [])] },
        forwardedFrom: null,
        // Beside the buttons, never folded as `detail` is: what becomes of the damaged file is read before the second one is pressed.
        why: `Reason: ${closed.why}.\nUntil it opens, agents get no messages and cannot send any. ${damaged
            ? 'You can start with an empty mailbox. The damaged file is kept beside it.'
            : 'What they already have is not lost. Genie also tries again by itself.'}`,
    };
}
