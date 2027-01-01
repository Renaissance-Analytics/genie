import { Button } from '@particle-academy/react-fancy';
import { useContext, useState, type ReactNode } from 'react';
import { CardReadContext, heldWords } from '../card-read.js';

/** What stays at the lower edge while the rest of the card scrolls under it. In a very low window it stands after the rest. */
export const FOOT_STAYS = 'sticky bottom-0 z-[5] border-t border-transparent bg-[var(--bg-1)] in-data-[more-below]:border-[var(--border-1)] in-data-[foot-flows]:relative';

/**
 * The edge of a card with answers that stay. It is drawn over the card and takes no room: a border would be under the answers once the card stands
 * at its end, and lift them by its width. Each card gives its colour (`after:border-...`).
 */
export const CARD_EDGE = 'relative rounded-lg after:pointer-events-none after:absolute after:inset-0 after:z-[6] after:rounded-lg after:border';

/** Over the answers while they are held, and the first thing the keyboard comes to before them; it keeps its place under the keyboard once all is read. It takes no room, so nothing moves when it goes. */
export function ReadOn() {
    const { unread, missing, saidBy, onward } = useContext(CardReadContext), [focused, setFocused] = useState(false);
    if (!unread && !focused) return null;
    return <>
        {unread ? <span id={saidBy} className="sr-only">{heldWords(missing)}</span> : null}
        <Button type="button" size="xs" icon="chevron-down" data-action="card-read-on" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={(e) => { onward(); if (e.detail > 0) setFocused(false); }}
            className="absolute bottom-full right-3 mb-1 rounded-full border border-[var(--border-1)] bg-[var(--bg-2)] px-2.5 text-xs shadow-lg">More to read</Button>
    </>;
}

/** The answers of a card of the column and what belongs beside them. The card's padding is 3 at the sides and below; this covers it. */
export function CardFoot({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <div data-card-foot="" className={`${FOOT_STAYS} -mx-3 -mb-3 shrink-0 rounded-b-lg px-3 pb-3 pt-2 ${className}`}><ReadOn />{children}</div>;
}
