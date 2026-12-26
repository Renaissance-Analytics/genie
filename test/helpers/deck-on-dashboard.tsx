import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentRow } from '../../src/core/dashboard-view.js';
import type { DeckItem, SignalAction, SignalState } from '../../src/core/deck.js';
import type { ApprovalAnswering } from '../../src/core/approval-answering.js';
import { EMPTY_NOTICES, isNoticeToast, noticeReducer, noticeView } from '../../src/core/genie-notices.js';
import { Dashboard } from '../../src/renderer/components/Dashboard.js';
import { NoticeToastStack } from '../../src/renderer/components/NoticeToasts.js';

/**
 * THE WAITING ITEMS AS THE DASHBOARD DRAWS THEM (Tynn #730: the Deck is not a page). The Deck page is gone; its rows are the
 * Dashboard's waiting items under each agent's row, and the tests that read those rows draw them through this helper: one agent
 * row per agent named by an item, every row opened, the Deck's own props.
 *
 * Since Tynn #1068 an item of Genie's own, or of no agent on the board, is not a Dashboard row: it is a notice TOAST, drawn
 * here as the Shell draws it (NoticeToastStack, every notice shown), after the Dashboard — the same DeckRow inside.
 */
export interface DeckOnDashboardProps {
    items: readonly DeckItem[];
    signals: SignalState;
    answering: readonly ApprovalAnswering[] | null;
    onAnswer: (item: DeckItem, optionId: string, note?: string) => void;
    onOpenItem: (item: DeckItem) => void;
    onNavigate?: ((route: string) => void) | undefined;
    onSignalAction?: ((action: SignalAction) => void) | undefined;
    onAnswerForm?: ((item: DeckItem, selections: string[][], notes: string[]) => void) | undefined;
    onTell?: ((item: DeckItem, text: string) => void) | undefined;
    formRefusal?: { itemId: string; reason: string } | null | undefined;
    focusId?: string | null | undefined;
    onDismiss?: ((item: DeckItem, notes: string[]) => void) | undefined;
    onDismissOlder?: ((olderThanMs: number) => void) | undefined;
    onDismissStale?: ((ids: string[]) => void) | undefined;
    onTrustWorkspace?: ((workspaceId: string) => Promise<unknown>) | undefined;
    initiallyExpanded?: readonly string[] | undefined;
    busy?: { itemId: string; optionId: string } | null | undefined;
    toastIds?: ReadonlySet<string> | undefined;
    now?: number | undefined;
    /** The board's own width, where a test says it. */
    boardWidth?: number | undefined;
}

const rowFor = (item: DeckItem): AgentRow => ({
    id: item.agentId!, name: item.agentName ?? item.agentId!, provider: 'claude', workspaceId: item.workspaceId ?? 'ws_none', fidelity: 'declared', state: 'working',
    duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null,
});

export function DeckOnDashboard(props: DeckOnDashboardProps) {
    const withAgent = props.items.filter((i) => i.agentId !== null);
    const rows = [...new Map(withAgent.map((i) => [i.agentId!, rowFor(i)])).values()];
    const workspaceIds = [...new Set(['ws_none', ...rows.map((r) => r.workspaceId)])];
    // A workspace is named as the rail says it (its NAME, never its id); one this machine has no name for is said as such.
    const nameOf = (id: string): string => props.items.find((i) => i.workspaceId === id && i.workspaceName)?.workspaceName ?? 'A workspace not known here';
    const { onNavigate, focusId, boardWidth, ...waiting } = props;
    const onBoard = new Set(rows.map((r) => r.id));
    const notices = noticeReducer(noticeReducer(EMPTY_NOTICES, { kind: 'items', items: props.items, onBoard, dnd: false }), { kind: 'expand', on: true });
    const view = noticeView(notices, props.items.filter((i) => isNoticeToast(i, onBoard)), onBoard);
    return (
        <>
            <Dashboard
                rows={rows}
                boardWidth={boardWidth}
                workspaces={workspaceIds.map((id) => ({ id, path: `/w/${id}`, name: nameOf(id) }))}
                onOpenAgent={() => {}}
                onAddAgent={() => {}}
                onNavigate={onNavigate}
                waiting={{ ...waiting, focusItemId: focusId ?? null, initiallyOpen: rows.map((r) => r.id) }}
            />
            <div data-toast-column="">
                <NoticeToastStack view={view} onExpand={() => {}} row={{
                    answering: props.answering, onAnswer: props.onAnswer, onOpenItem: props.onOpenItem, onAnswerForm: props.onAnswerForm,
                    formRefusal: props.formRefusal ?? null, focusId: focusId ?? null, focusRef: { current: null }, onDismiss: props.onDismiss,
                    now: props.now ?? Date.now(), initiallyExpanded: props.initiallyExpanded, busy: props.busy, onTrustWorkspace: props.onTrustWorkspace,
                }} />
            </div>
        </>
    );
}

export const drawDeck = (props: DeckOnDashboardProps): string => renderToStaticMarkup(<DeckOnDashboard {...props} />);

/** Genie's notices as the Shell's toast column draws them (Tynn #1068), every one shown: for the tests that read a notice's card. */
export function drawNoticeToasts(items: readonly DeckItem[], now = Date.now()): string {
    return drawDeck({ items, signals: { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as SignalState, answering: null, onAnswer: () => {}, onOpenItem: () => {}, now });
}
