import { Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useReducer, useRef } from 'react';
import { answersAtOnce } from '../../core/at-once.js';
import { deckPreview, noticeClass, type DeckItem } from '../../core/deck.js';
import { EMPTY_NOTICES, NOTICE_INFO_MS, noticeReducer, noticeView, type NoticeStackView } from '../../core/genie-notices.js';
import { personText } from '../../core/person-text.js';
import { heldAs } from '../../core/sent-answers.js';
import { ToastFold } from '../toast-fold.js';
import { CARD_EDGE } from './CardFoot.js';
import { DeckRow, type RowProps } from './DeckRow.js';

/**
 * GENIE'S NOTICES AS TOASTS (Tynn #1068). The rules are core/genie-notices.ts; this draws them, in the bottom-left toast column
 * (ToastColumn) with the approvals, on every page. Each card IS the Deck's own row (DeckRow): the notice's text, its detail,
 * its provider's logo, why Genie asks, and its own buttons, answered through the Deck's one path - so a notice answered here,
 * on another window or by its producer leaves every one of them.
 *
 * ACTION NEEDED cards are outlined in the warning colour and say "Needs you"; INFO cards are quiet and leave on their own.
 */
export function NoticeToastStack({ view, row, onExpand }: { view: NoticeStackView; row: RowProps; onExpand: (on: boolean) => void }) {
    if (view.total === 0) return null;
    return (
        <div data-notice-toasts="" data-total={view.total} role="region" aria-label={`Genie notices: ${view.total}`} className="contents">
            {view.shown.map((item) => {
                const action = noticeClass(item) === 'action';
                return (
                    <ToastFold key={item.id} id={item.id} of={heldAs(item)} needs={action} atOnce={answersAtOnce(item)} who={item.agentName} title={deckPreview(personText(item.title)).preview}>
                    <div data-notice-toast={item.id} data-notice-class={action ? 'action' : 'info'}
                        className={`flex flex-col ${CARD_EDGE} bg-[var(--bg-1)] text-[13px] shadow-lg ${action ? 'after:border-[var(--warning)]/50' : 'after:border-[var(--border-1)]'}`}>
                        <div className="flex shrink-0 items-center gap-1.5 px-3 pt-2 text-[11px] text-[var(--fg-3)]">
                            <Icon name={action ? 'hand' : 'sparkles'} size="xs" className={action ? 'text-[var(--warning)]' : ''} />
                            <span className="font-semibold text-[var(--fg-1)]">{item.agentName ?? 'Genie'}</span>
                            {action ? <span data-notice-needs="" className="text-[var(--warning)]">Needs you</span> : null}
                        </div>
                        <DeckRow item={item} {...row} stacked />
                    </div>
                    </ToastFold>
                );
            })}
            {view.more > 0 ? (
                <Button type="button" size="xs" data-notice-more={view.more} className="pointer-events-auto shrink-0 self-start rounded-full border border-[var(--border-1)] bg-[var(--bg-1)] px-3 shadow-lg" onClick={() => onExpand(true)}>
                    {`+${view.more} more from Genie`}
                </Button>
            ) : view.expanded ? (
                <Button type="button" size="xs" data-notice-fewer="" className="pointer-events-auto shrink-0 self-start rounded-full border border-[var(--border-1)] bg-[var(--bg-1)] px-3 shadow-lg" onClick={() => onExpand(false)}>
                    Show fewer
                </Button>
            ) : null}
        </div>
    );
}

/**
 * The stack's state, held by the Shell: what arrived, what waits under Do Not Disturb, which INFO notices are spent. Each INFO
 * card drawn gets one timer; when it fires the card leaves and `timedOut` puts the item away (the Shell answers its Dismiss).
 */
export function useNoticeToasts(items: readonly DeckItem[], onBoard: ReadonlySet<string>, dnd: boolean, timedOut: (item: DeckItem) => void, always?: (item: DeckItem) => boolean): { view: NoticeStackView; expand: (on: boolean) => void } {
    // The first render already knows what arrived under DND, so nothing flashes on boot.
    const [state, dispatch] = useReducer(noticeReducer, null, () => noticeReducer(EMPTY_NOTICES, { kind: 'items', items, onBoard, dnd }));
    useEffect(() => { dispatch({ kind: 'items', items, onBoard, dnd }); }, [items, onBoard, dnd]);
    // Of these items already: one that comes under Do Not Disturb waits from the start, so its time is not begun (Tynn #1342).
    const view = noticeView(noticeReducer(state, { kind: 'items', items, onBoard, dnd }), items, onBoard, always);
    const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const latest = useRef({ items, timedOut });
    latest.current = { items, timedOut };
    const timedKey = view.timed.join('\n');
    useEffect(() => {
        for (const id of view.timed) {
            if (timers.current.has(id)) continue;
            timers.current.set(id, setTimeout(() => {
                timers.current.delete(id);
                dispatch({ kind: 'expire', id });
                const item = latest.current.items.find((i) => i.id === id);
                if (item) latest.current.timedOut(item);
            }, NOTICE_INFO_MS));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [timedKey]);
    useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);
    return { view, expand: (on) => dispatch({ kind: 'expand', on }) };
}
