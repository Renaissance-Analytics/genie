import { COPY_DETAIL_OPTION, type DeckItem } from './deck.js';
import { KEPT_DISK_OPEN_OPTION } from './kept-files.js';
import { MAIL_LOST_SHOW_OPTION } from './mail-lost.js';
import { OPEN_UPDATES_OPTION, OPEN_UPDATE_LOG_OPTION } from './main-errors.js';
import { SECURITY_OPEN_OPTION } from './security-notices.js';

/**
 * WHICH NOTICES ARE ANSWERED WITHOUT HAVING BEEN READ (Tynn #1744). The answers of a card rest until what they answer was in view
 * (renderer/read-down.ts), so that nobody allows, changes, pays for or destroys something unread. A notice of Genie's own that only tells asks
 * for no such care: to put it away, or to look at more of it, works at once, also with all its words opened.
 *
 * It is the button that says so, by its id, here and nowhere else. One that is not named is held, and it holds the whole notice: beside
 * "Trust", "Not now" rests too. What an agent asks is always held.
 */
const TELLS: ReadonlySet<string> = new Set([
    // It goes, or it waits for later.
    'dismiss', 'later', 'not-now',
    // Something opens, or is copied.
    'open-log', OPEN_UPDATE_LOG_OPTION, OPEN_UPDATES_OPTION, 'report', KEPT_DISK_OPEN_OPTION, MAIL_LOST_SHOW_OPTION, COPY_DETAIL_OPTION,
    // What Genie was doing by itself is done once more.
    'retry',
]);

export const answersAtOnce = (item: Pick<DeckItem, 'source' | 'answer' | 'link'>): boolean =>
    item.source === 'genie' && item.answer.kind === 'inline' && item.answer.options.length > 0 && item.answer.options.every((option) =>
        // "Open" is a page only where there is one: a site's changes the computer first (site-reach.ts).
        TELLS.has(option.id) || (option.id === SECURITY_OPEN_OPTION && (option.link ?? item.link) !== undefined));
