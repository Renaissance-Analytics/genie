import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import { Button } from '@particle-academy/react-fancy';
import type { ChatThreadMessage } from './ChatFlyout.js';

export interface SentPlace {
    readonly id: string;
    readonly where: 'above' | 'below';
    readonly text: string;
    /** What it is called: "Your message", or what became of it when it was not sent. */
    readonly says: string;
    readonly refused: boolean;
}

type Looked = Pick<ChatThreadMessage, 'id' | 'from' | 'who' | 'text' | 'send' | 'withdrawn'>;
const whose = (m: Looked): string => m.who ?? (m.from === 'you' ? 'you' : 'agent');

/**
 * The message a person looks for: their newest, and that one only. Until it is answered: the agent wrote after it and is at rest (what it
 * writes at work may be about what came before); from then on it is `answered`, also at work again. One that was not sent, until
 * something is done about it.
 */
export function lookedFor(messages: readonly Looked[], atWork: boolean, answered?: string): Omit<SentPlace, 'where'> | null {
    const at = messages.findLastIndex((m) => whose(m) === 'you' && m.withdrawn !== true), it = messages[at];
    if (!it) return null;
    if (it.send?.stage === 'refused') return { id: it.id, text: it.text, says: it.send.unknown ? 'May not have arrived' : 'Not sent', refused: true };
    if (it.id === answered) return null;
    return !atWork && messages.slice(at + 1).some((m) => whose(m) === 'agent') ? null : { id: it.id, text: it.text, says: 'Your message', refused: false };
}

/** Less of it than this at an edge, a line of its text, is out of view. */
const SLIVER = 24;

/**
 * WHERE THE PERSON'S MESSAGE IS WHEN IT IS NOT IN VIEW (Tynn #1718). A chat at its end follows what arrives, so a minute of mail pushes
 * what was just sent out of the top; read further up, it is below. `look` is called when the scroller moved; each draw looks by itself,
 * after the chat has put its end or the reader's place in view.
 */
export function useSentPlace(scroller: RefObject<HTMLElement | null>, messages: readonly Looked[], atWork: boolean, answered?: string): { readonly place: SentPlace | null; readonly look: () => void; readonly show: () => void } {
    const [place, setPlace] = useState<SentPlace | null>(null), sought = lookedFor(messages, atWork, answered);
    const find = (id: string): HTMLElement | undefined => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-chat-message][data-who="you"]') ?? [])].findLast((m) => m.dataset['chatMessage'] === id);
    const look = (): void => {
        const row = sought ? find(sought.id)?.getBoundingClientRect() : undefined, view = scroller.current?.getBoundingClientRect();
        const least = Math.min(SLIVER, (row?.height ?? 0) / 2);
        const where = !row || !view || view.height === 0 ? null : row.bottom < view.top + least ? 'above' as const : row.top > view.bottom - least ? 'below' as const : null;
        const next = sought && where ? { ...sought, where } : null;
        setPlace((was) => (was?.id === next?.id && was?.where === next?.where && was?.says === next?.says && was?.text === next?.text ? was : next));
    };
    useLayoutEffect(look);
    return { place, look, show: () => { if (place) find(place.id)?.scrollIntoView?.({ block: 'center' }); } };
}

/** The line itself, laid over the thread: it takes no room, so nothing moves for it. It takes no focus (genie#1235), as Jump to latest. */
export function SentPlaceLine({ place, onShow, touch = false }: { place: SentPlace; onShow: () => void; touch?: boolean | undefined }): ReactNode {
    return (
        <Button
            type="button"
            size="xs"
            icon={place.where === 'above' ? 'arrow-up' : 'arrow-down'}
            data-sent-place={place.where}
            tabIndex={-1}
            title="Show this message"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onShow}
            className={`pointer-events-auto max-w-[90%] rounded-full border bg-[var(--surface)] px-3 py-1 text-[11px] shadow-md hover:bg-[var(--bg-2)] ${touch ? 'min-h-11 text-[13px]' : ''} ${place.refused ? 'border-[var(--danger)] text-[var(--danger)]' : 'border-[var(--border-2)] text-[var(--fg-2)]'}`}
        >
            <span className="block min-w-0 truncate">{place.says} · {place.text.replace(/\s+/g, ' ').trim().slice(0, 80)}</span>
        </Button>
    );
}
