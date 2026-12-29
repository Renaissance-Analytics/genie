import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { AnswerRefused } from '../core/approval-answering.js';
import type { DeckItem } from '../core/deck.js';
import { isDeckItemGone } from '../core/deck-answer-wire.js';
import { NOTHING_SENT, SETTLE_MS, SILENT_MS, sentKey, stillSent, withoutSent, type RefusedAnswer, type Sent } from '../core/sent-answers.js';
import type { GenieSnapshot } from './bridge.js';
import { useAtComputer, useReadHere } from './shown-computer.js';

/**
 * The host's estate as this window draws it: without the approvals the person has just answered (core/sent-answers.ts).
 * `send`: one was pressed; `went` ends with the host's refusal in words, or null. A request the host took an answer for is
 * over, so its card does not come back (Tynn #1332). `at`: the computer shown, whose own these are (shown-computer.ts).
 */
export function useSentAnswers(host: GenieSnapshot, at = ''): { snapshot: GenieSnapshot; refused: RefusedAnswer | null; send: (item: DeckItem, note: string, went: Promise<string | AnswerRefused | null>) => void } {
    const [sent, setSent] = useAtComputer<Sent>(at, NOTHING_SENT);
    const [refused, setRefused] = useAtComputer<RefusedAnswer | null>(at, null);
    const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => () => { for (const t of timers.current) clearTimeout(t); }, []);
    const { deckItems } = host;
    const here = useReadHere(at);
    useEffect(() => { if (deckItems !== null && here(deckItems)) setSent((now) => stillSent(now, deckItems)); }, [deckItems, here, setSent]);
    const send = useCallback((item: DeckItem, note: string, went: Promise<string | AnswerRefused | null>): void => {
        const key = sentKey(item), press = {};
        const back = (): void => setSent((now) => { if (now.get(key) !== press) return now; const next = new Map(now); next.delete(key); return next; });
        const later = (ms: number): ReturnType<typeof setTimeout> => { const t = setTimeout(() => { timers.current.delete(t); back(); }, ms); timers.current.add(t); return t; };
        setRefused(null);
        setSent((now) => new Map(now).set(key, press));
        const silent = later(SILENT_MS);
        void went.then((said) => {
            const { reason, next } = said === null || typeof said === 'string' ? { reason: said, next: undefined } : said;
            if (reason === null && item.request) {
                clearTimeout(silent);
                timers.current.delete(silent);
                setSent((now) => new Map(now).set(key, press));
                return;
            }
            // Gone already, by whoever answered it: there is nothing to answer again.
            if (reason === null || isDeckItemGone(reason)) { later(SETTLE_MS); return; }
            setRefused({ key, reason, note, ...(next ? { next } : {}) });
            back();
        });
    }, [setSent, setRefused]);
    const snapshot = useMemo(() => {
        const left = withoutSent(deckItems, sent);
        return left === deckItems ? host : { ...host, deckItems: left as GenieSnapshot['deckItems'] };
    }, [host, deckItems, sent]);
    return { snapshot, refused, send };
}
