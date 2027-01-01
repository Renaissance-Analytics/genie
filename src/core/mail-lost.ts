import { fullDateTime } from './clock-words.js';
import type { DeckItem } from './deck.js';

/**
 * THE AGENTS’ MAIL WAS DAMAGED (Tynn #1684; main/mail-db.ts set the old file aside and went on). Pure. The person is told until they
 * close it: with a copy, how old it was; without one, that the mailbox is a new one; and always that the old file is kept.
 */
export const MAIL_LOST_DECK_ID = 'mail-lost';
export const MAIL_LOST_SHOW_OPTION = 'show';

export interface MailLost {
    readonly at: string;
    /** The old file's name, beside the mail; never shown. */
    readonly kept: string;
    /** Of when the copy was that the mail was taken from; `null` = there was none. */
    readonly copyAt: string | null;
    /** Messages the copy did not have and the old file still gave. */
    readonly more: number;
}

/** What Genie names a damaged mail database it set aside, and nothing else: a window shows no other file. */
export const isKeptMail = (name: string): boolean => /^mail[.]db[.]damaged-[0-9]+$/.test(name);

export function mailLostDeckItem(lost: MailLost, when: (at: string) => string = (at) => fullDateTime(Date.parse(at))): DeckItem {
    const { more, copyAt } = lost, none = copyAt === null;
    const from = none
        ? `Genie could not read the agents’ mail any more, and there was no copy to take it from. So Genie started with a new${more === 0 ? ', empty' : ''} mailbox.`
        : `Genie could not read the agents’ mail any more, so it took the mail from its copy of ${when(copyAt)}.`;
    const rest = more > 0
        ? `Genie could still read ${more} ${none ? '' : 'later '}message${more === 1 ? '' : 's'} in the old file, and ${more === 1 ? 'it is' : 'they are'} here${none ? '' : ' too'}. Any others are only in the old file, which is kept.`
        : none ? 'The old file is kept.' : 'Mail after that time is only in the old file, which is kept.';
    return {
        id: MAIL_LOST_DECK_ID,
        source: 'genie',
        notice: 'action',
        agentId: null,
        agentName: null,
        workspaceId: null,
        title: 'The agents’ mail was damaged',
        blocking: false,
        priority: 'high',
        at: Date.parse(lost.at),
        answer: { kind: 'inline', options: [{ id: MAIL_LOST_SHOW_OPTION, label: 'Show the old file', tone: 'ok' }, { id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] },
        forwardedFrom: null,
        why: `${from}\n${rest}`,
    };
}
