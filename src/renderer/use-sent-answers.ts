import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeckItem } from '../core/deck.js';
import { isDeckItemGone } from '../core/deck-answer-wire.js';
import { NOTHING_SENT, SETTLE_MS, SILENT_MS, sentKey, stillSent, withoutSent, type RefusedAnswer, type Sent } from '../core/sent-answers.js';
import type { GenieSnapshot } from './bridge.js';

/**
 * The host's estate as this window draws it: without the approvals the person has just answered (core/sent-answers.ts).
 * `send`: one was pressed; `went` ends with the host's refusal in words, or null.
 */
export function useSentAnswers(host: GenieSnapshot): { snapshot: GenieSnapshot; refused: RefusedAnswer | null; send: (item: DeckItem, note: string, went: Promise<string | null>) => void } {
    const [sent, setSent] = useState<Sent>(NOTHING_SENT);
    const [refused, setRefused] = useState<RefusedAnswer | null>(null);
    const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
    const { deckItems } = host;
    useEffect(() => { if (deckItems !== null) setSent((now) => stillSent(now, deckItems)); }, [deckItems]);
    const send = useCallback((item: DeckItem, note: string, went: Promise<string | null>): void => {
        const key = sentKey(item), press = {};
        const back = (): void => setSent((now) => { if (now.get(key) !== press) return now; const next = new Map(now); next.delete(key); return next; });
        const later = (ms: number): void => { const t = setTimeout(() => { timers.current.delete(t); back(); }, ms); timers.current.add(t); };
        setRefused(null);
        setSent((now) => new Map(now).set(key, press));
        later(SILENT_MS);
        void went.then((reason) => {
            // Gone already, by whoever answered it: there is nothing to answer again.
            if (reason === null || isDeckItemGone(reason)) return later(SETTLE_MS);
            setRefused({ key, reason, note });
            back();
        });
    }, []);
    const snapshot = useMemo(() => {
        const left = withoutSent(deckItems, sent);
        return left === deckItems ? host : { ...host, deckItems: left as GenieSnapshot['deckItems'] };
    }, [host, deckItems, sent]);
    return { snapshot, refused, send };
}
