import { Button } from '@particle-academy/react-fancy';
import { useEffect, useReducer } from 'react';
import { personLine } from '../../core/person-text.js';
import { firstCouncilDeckId, readsOnPage } from '../../core/council-deck.js';
import { isCouncilRoute } from '../../core/council-page.js';
import { heldAs, refusedOn, whyBesides, type RefusedAnswer } from '../../core/sent-answers.js';
import { answeringFor, deckApproval, type ApprovalAnswering } from '../../core/approval-answering.js';
import type { DeckItem } from '../../core/deck.js';
import { EMPTY_TOASTS, toastReducer, toastView, type ToastStackView } from '../../core/approval-toasts.js';
import { workspaceLabel } from '../../core/workspace-label.js';
import { KeptWordsContext, type KeptWords } from '../kept-words.js';
import { ToastFold } from '../toast-fold.js';
import { WorkspaceSwatch } from '../workspace-colors.js';
import { CARD_EDGE } from './CardFoot.js';
import { ApprovalCard } from './ApprovalCard.js';
import { DeployPlanCard } from './DeployPlanCard.js';

/**
 * THE APPROVAL TOASTS (Tynn #730; the owner, 2026-11-14) — everything waiting in the Deck for an approval, answered from
 * whatever page is open. The rules are `core/approval-toasts.ts`; this draws them.
 *
 * ## Where
 *
 * BOTTOM-LEFT of the PAGE COLUMN (Shell: the content beside the rail, before the chat dock). Inside that column it is over
 * the content, clear of the sidebar nav on its left, and the chat — with its input — is a column after the page, so a
 * toast cannot cover the chat input at any width (`toastBox`; Genie's own alert toasts are bottom-left too, genie#1211).
 *
 * ## What
 *
 * A toast is an ApprovalCard — the card an agent's page and chat used to carry — with the asking agent and workspace above
 * it: the exact command, the optional note, the item's own options (Allow / Deny, or whatever it offers), and "Trust this
 * workspace" where the card offers it. Answering calls the Deck's own `onAnswer`, the one resolution path
 * (`deckAnswerRoute`), so an approval answered here, in the chat or on another device leaves the snapshot, and so leaves
 * every one of them. It stays until then; there is no Later and no timeout.
 */

export interface ApprovalToastStackProps {
    view: ToastStackView;
    /** Allow / Deny / the item's own option — the Deck's answer — with the note typed on this request ('' = none). */
    onAnswer: (item: DeckItem, optionId: string, note: string) => void;
    /** The last answer the host would not take: that card is back, with why (Tynn #1255). */
    refusedAnswer?: RefusedAnswer | null | undefined;
    /** The answers this window has sent, from anywhere in it (Tynn #1332): the notice of the same request is off with its card. */
    answering?: readonly ApprovalAnswering[] | null | undefined;
    /** "+N more" opened (true) or folded back (false). */
    onExpand: (on: boolean) => void;
    /** Open the asking agent's chat. Absent = the toast offers no door. */
    onOpenAgent?: ((item: DeckItem) => void) | undefined;
    /** Trust the item's workspace from its card (Tynn #618). Absent = not offered. */
    onTrustWorkspace?: ((workspaceId: string) => Promise<unknown>) | undefined;
    /**
     * The workspaces this window knows (the snapshot's). An item can arrive with a workspaceId and no name; the toast reads
     * the name here, the way the Dashboard row does, rather than call the workspace unknown.
     */
    workspaces?: readonly { id: string; path: string; name?: string | undefined; color?: string | undefined }[] | null | undefined;
    /** The agents this window knows, for an item that carries its agent but no workspace. */
    agents?: readonly { id: string; workspaceId: string }[] | null | undefined;
    /** What is written in the cards, kept by the window. Absent = only while a card is drawn. */
    kept?: KeptWords | undefined;
}

/** What is written belongs to this request of this card. */
export const cardWords = (item: DeckItem): string => `${firstCouncilDeckId(item.id)} ${item.request ?? ''}`;

type Where = { name: string; color: string | undefined };

function workspaceOf(item: DeckItem, { workspaces, agents }: Pick<ApprovalToastStackProps, 'workspaces' | 'agents'>): Where {
    const own = item.workspaceName?.trim();
    if (own) return { name: own, color: item.workspaceColor };
    const id = item.workspaceId ?? agents?.find((a) => a.id === item.agentId)?.workspaceId ?? null;
    // No workspace at all is Genie's own ask (approval-queue.ts): it is Genie's, never a workspace "not known here".
    if (id === null) return { name: 'Genie', color: item.workspaceColor };
    const known = workspaces?.find((w) => w.id === id);
    if (!known) return { name: 'a workspace not known here', color: item.workspaceColor };
    return { name: workspaceLabel(workspaces, known.id), color: item.workspaceColor ?? known.color };
}

function ToastCard({ item, refusedAnswer: refused, answering, onAnswer, onOpenAgent, onTrustWorkspace, workspaces, agents }: { item: DeckItem } & Pick<ApprovalToastStackProps, 'refusedAnswer' | 'answering' | 'onAnswer' | 'onOpenAgent' | 'onTrustWorkspace' | 'workspaces' | 'agents'>) {
    const where = workspaceOf(item, { workspaces, agents });
    const options = item.answer.kind === 'inline' ? item.answer.options : [];
    return (
        <div data-approval-toast={item.id} className={`flex flex-col ${CARD_EDGE} bg-[var(--bg-1)] p-3 text-[13px] shadow-lg after:border-[var(--warning)]/40`}>
            <div className="mb-2 flex shrink-0 items-center gap-2 text-[11px] text-[var(--fg-3)]">
                <span data-approval-toast-agent="" className="font-semibold text-[var(--fg-1)]">{item.agentName ?? 'An agent'}</span>
                <span aria-hidden="true">·</span>
                {/* The workspace's colour beside its name (genie#1300). */}
                <WorkspaceSwatch color={where.color} />
                <span data-approval-toast-workspace="" className="min-w-0 flex-1 truncate">{where.name}</span>
                {onOpenAgent && item.agentId && !readsOnPage(item) ? (
                    <Button type="button" size="xs" variant="ghost" data-toast-open={item.id} onClick={() => onOpenAgent(item)} title={isCouncilRoute(item.link) ? 'Open it in its council' : "Open this agent's chat"}>Open</Button>
                ) : null}
            </div>
            {item.deploy ? <DeployPlanCard item={item} plan={item.deploy} bounded {...refusedOn(refused, item)} onAnswer={(it, optionId) => onAnswer(it, optionId, '')} /> : <ApprovalCard
                key={item.request}
                flat
                compact
                growsUp
                bounded
                heldAs={heldAs(item)}
                noNote={item.noNote}
                noteHint={item.noteHint}
                approval={{ question: personLine(item.title), options, why: whyBesides(item, refused) }}
                {...refusedOn(refused, item)}
                lines={item.lines}
                weights={item.weights && { item: item.id, members: item.weights }}
                agentName={item.agentName ?? undefined}
                // Pressed here, it leaves (core/sent-answers.ts); pressed in the chat or on the agent's page, it is off until it goes.
                answering={item.id.startsWith('approval:') ? answeringFor(answering ?? null, item.agentId ?? '', deckApproval(item)) : null}
                read={onOpenAgent && readsOnPage(item) ? <Button type="button" size="xs" icon="book-open" data-toast-open={item.id} onClick={() => onOpenAgent(item)} title="All of it, on its council's page">Read it</Button> : undefined}
                onAnswer={(optionId, note) => onAnswer(item, optionId, note)}
                onTrustWorkspace={onTrustWorkspace && item.workspaceId ? () => onTrustWorkspace(item.workspaceId!) : undefined}
            />}
        </div>
    );
}

/** The stack itself: a pure function of its view — no state, so a test can render it and read its handlers. */
export function ApprovalToastStack({ view, refusedAnswer, answering, onAnswer, onExpand, onOpenAgent, onTrustWorkspace, workspaces, agents, kept }: ApprovalToastStackProps) {
    if (view.total === 0) return null;
    return (
        <div
            data-approval-toasts=""
            data-total={view.total}
            data-expanded={view.expanded ? 'true' : 'false'}
            role="region"
            aria-label={`Approvals waiting: ${view.total}`}
            // The first toast is the one most worth answering: it sits in the corner, the rest stack above it, "+N more" on top.
            // No box of its own: its cards stand in the one order of the column (ToastColumn), where the open one of all stacks is in the corner.
            className="contents"
        >
            {view.shown.map((item) => (
                // A council's request says something else after a vote weight was changed on it, and is still the same notice (Tynn #1288).
                <ToastFold key={firstCouncilDeckId(item.id)} id={item.id} of={heldAs(item)} needs who={item.agentName} title={personLine(item.title)}>
                    <KeptWordsContext.Provider value={kept ? { all: kept, card: cardWords(item) } : null}><ToastCard item={item} refusedAnswer={refusedAnswer} answering={answering} onAnswer={onAnswer} onOpenAgent={onOpenAgent} onTrustWorkspace={onTrustWorkspace} workspaces={workspaces} agents={agents} /></KeptWordsContext.Provider>
                </ToastFold>
            ))}
            {view.more > 0 ? (
                <Button type="button" size="xs" data-toast-more={view.more} className="pointer-events-auto shrink-0 self-start rounded-full border border-[var(--warning)]/40 bg-[var(--bg-1)] px-3 shadow-lg" onClick={() => onExpand(true)}>
                    {`+${view.more} more waiting for approval`}
                </Button>
            ) : view.expanded ? (
                <Button type="button" size="xs" data-toast-fewer="" className="pointer-events-auto shrink-0 self-start rounded-full border border-[var(--border-1)] bg-[var(--bg-1)] px-3 shadow-lg" onClick={() => onExpand(false)}>
                    Show fewer
                </Button>
            ) : null}
        </div>
    );
}

/**
 * The stack's rules, as state: what arrived, what waits under Do Not Disturb, whether "+N more" is open. HELD BY THE SHELL
 * (not by the stack), because the agent's page and its chat need to know which approvals a toast carries — they show a
 * marker for those and no second set of buttons (agent-view.ts `approvalPlacement`).
 */
export function useApprovalToasts(items: readonly DeckItem[], dnd: boolean, always?: (item: DeckItem) => boolean): { view: ToastStackView; expand: (on: boolean) => void } {
    // The first render already knows what arrived under DND, so nothing flashes on boot.
    const [state, dispatch] = useReducer(toastReducer, null, () => toastReducer(EMPTY_TOASTS, { kind: 'items', items, dnd }));
    useEffect(() => { dispatch({ kind: 'items', items, dnd }); }, [items, dnd]);
    return {
        // Of these items already: what came under Do Not Disturb is no notice for the one draw before the effect says so (Tynn #1332).
        view: toastView(toastReducer(state, { kind: 'items', items, dnd }), items, always),
        expand: (on) => dispatch({ kind: 'expand', on }),
    };
}
