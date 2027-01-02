import type { DeckItem } from '../core/deck.js';
import { readTimed } from '../core/timed-text.js';
import { agoDay } from './day.js';
import { useNow } from './use-now.js';

/** `text` with when it arrived after its first line; as it is when no time was sent. */
function said(text: string, arrivedAt: number | undefined, now: Date): string {
    const day = agoDay(arrivedAt, { now });
    if (day === '') return text;
    const [first, ...rest] = text.split('\n');
    return [`${first} It arrived ${day}.`, ...rest].join('\n');
}

/**
 * A WAITING ITEM AS IT IS READ NOW (Tynn #1693): its `why` and its lines say when what they are about arrived. Read again every
 * minute, so "yesterday" does not stand on a notice that is left open for days. The times in its detail are the reader's (Tynn #1735). For drawing only: an answer goes with the item as sent.
 */
export function useArrived(item: DeckItem): DeckItem {
    const timed = item.arrivedAt !== undefined || item.detailTimes !== undefined || (item.lines?.some((l) => l.arrivedAt !== undefined) ?? false);
    const at = useNow(timed, undefined, 60_000);
    if (!timed) return item;
    const now = new Date(at);
    return {
        ...item,
        ...(item.why ? { why: said(item.why, item.arrivedAt, now) } : {}),
        ...(item.detail ? { detail: readTimed(item.detail, item.detailTimes, at) } : {}),
        ...(item.lines ? { lines: item.lines.map((l) => ({ ...l, text: said(l.text, l.arrivedAt, now) })) } : {}),
    };
}
