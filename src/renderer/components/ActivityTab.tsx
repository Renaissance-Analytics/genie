import type { ActivityFilter } from '../../core/activity.js';
import type { AgentRow } from '../../core/dashboard-view.js';
import type { DeckItem } from '../../core/deck.js';

/** STUB (Tynn #1134): the Dashboard's Activity tab lands in the next commit. */
export interface ActivityTabProps {
    rows?: readonly AgentRow[] | undefined;
    workspaces?: readonly { id: string; path: string; name?: string | undefined; color?: string | undefined }[] | undefined;
    waiting?: { items: readonly DeckItem[]; gone?: ReadonlySet<string> | undefined; onOpenItem: (item: DeckItem) => void; onAnswer: (item: DeckItem, optionId: string) => void } | undefined;
    now?: number | undefined;
    initialFilter?: Partial<ActivityFilter> | undefined;
}

export function ActivityTab(_props: ActivityTabProps) {
    return <div data-activity="" />;
}
