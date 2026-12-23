import type { DeckItem } from '../core/deck.js';
import { isAlertUrl } from '../core/security-notices.js';

/**
 * AN ALERT'S PAGE OPENS WHERE IT IS PRESSED (Tynn #1195). `elsewhere`: this window reads another machine, whose host has no
 * window here to open it in, so the page is opened here and nothing is answered. `false` = the host is to be answered.
 */
export function openedHere(item: DeckItem, optionId: string, elsewhere: boolean, open: (url: string) => void): boolean {
    const link = item.answer.kind === 'inline' ? item.answer.options.find((o) => o.id === optionId)?.link : undefined;
    if (!elsewhere || !isAlertUrl(link)) return false;
    open(link);
    return true;
}
