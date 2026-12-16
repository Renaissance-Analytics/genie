import type { DeckItem } from '../../core/deck.js';
import type { NoticeStackView } from '../../core/genie-notices.js';
import type { RowProps } from './DeckRow.js';

// RED STUB (Tynn #1068): draws nothing yet.
export function NoticeToastStack(_props: { view: NoticeStackView; row: RowProps; onExpand: (on: boolean) => void }) { return null; }
export function useNoticeToasts(_items: readonly DeckItem[], _onBoard: ReadonlySet<string>, _dnd: boolean, _timedOut: (item: DeckItem) => void): { view: NoticeStackView; expand: (on: boolean) => void } {
    return { view: { shown: [], more: 0, total: 0, expanded: false, timed: [] }, expand: () => {} };
}
