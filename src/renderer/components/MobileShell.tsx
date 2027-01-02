import { HostButton } from './HostButton.js';
import { AgentReadState, type AgentReadProblem } from './AgentReadState.js';
import { Button, Icon, Input, Tabs } from '@particle-academy/react-fancy';
import type { QuestionImageDraft } from '../../core/question-images.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { composerKey } from '../../core/send-key.js';
import { sendKeyNow } from '../send-key-store.js';

/** A fine pointer comes with a real keyboard often enough; a touch-only phone has neither. */
const hasHardwareKeyboard = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: fine)').matches;
import type { AgentRow } from '../../core/dashboard-view.js';
import type { ComingAgent } from '../../core/restore-states.js';
import { comingStatus, statusOf, summaryChips } from '../../core/dashboard-view.js';
import type { TreeNode } from '../../core/files-panel.js';
import { limitTitle, limitWords } from '../../core/limit-words.js';
import { workspaceLabel } from '../../core/workspace-label.js';
import { heldAs, refusedOn, whyBesides, type RefusedAnswer } from '../../core/sent-answers.js';
import type { DeckItem } from '../../core/deck.js';
import { chatAgentsKey, chatContext, chatThreadFrom } from '../../core/chat-view.js';
import type { ChatRefs } from '../../core/chat-markup.js';
import type { ChatSendOutcome } from '../../core/chat-send.js';
import { useFollowEnd } from '../follow-end.js';
import type { ToolOutputReply } from '../../core/tool-row-bound.js';
import type { AgentDetail } from '../bridge.js';
import type { AttachmentReply } from '../../core/thread-store.js';
import { MOBILE_PANELS, deviceLabelFromUserAgent, panelAfter, swipeStep, type MobilePanel } from '../../core/mobile.js';
import { timeLeftWords } from '../../core/pair-confirm.js';
import { useArrived } from '../arrived.js';
import { useNow } from '../use-now.js';
import { ApprovalCard } from './ApprovalCard.js';
import { DeployPlanCard } from './DeployPlanCard.js';
import { MobileKeep, type MobileKeepProps } from './MobileKeep.js';
import { RemoteRefusalBar } from './RemoteRefusalBar.js';
import { ChatActivityLine } from './ChatActivityLine.js';
import { PinnedTab } from './PinnedTab.js';
import { usePinned } from '../use-pins.js';
import { pinsFresh, pinsShown } from '../../core/pins.js';
import { ChatEarlier, ChatMessages, type ChatThreadMessage } from './ChatFlyout.js';
import { TakeControlContext, useStartedSince, type SendActions } from './ChatHeldSend.js';
import { SentPlaceLine, useSentPlace } from './SentPlace.js';
import { SendGrace, type HeldSend } from '../../core/send-grace.js';
import { seenNow, sentRows, withSends } from '../../core/sent-rows.js';
import { messagesInView, movedBy, type Place } from '../reader-place.js';
import type { PhoneOlder } from '../older-chat.js';
import { ChatProse } from './ChatProse.js';
import { ProviderLogo } from './ProviderLogo.js';
import { StartHeld } from './StartHeld.js';
import { KeptAnswer, type KeptAnswerProps } from './KeptAnswer.js';
import { QuestionForm } from './QuestionForm.js';
import type { LockedOut } from '../../core/machine-lock.js';
import { LockedOutPanel } from './LockedOutPanel.js';
import { KeptAway, LookOff, OnlyLookLine } from '../only-look.js';
import { DeckPress } from './DeckPress.js';
import { insteadOnPhone } from '../start-fix.js';
import { FailureLine } from './FailureLine.js';
import { StartFailureCard, type StartFixAnswer } from './StartFailureCard.js';
import { TynnKeyStrip } from './TynnKeyStrip.js';
import { TynnSyncMark, TynnSyncStrip, type SettleSync } from './TynnSync.js';
import type { RenewTynnKeyAnswer } from '../../core/tynn-key-state.js';
import type { StartFix } from '../../core/claude-start-failure.js';
import { questionRead } from '../../core/question-drafts.js';
import { keepAnswer, letAnswerGo, useKeptAnswer } from '../kept-answers.js';
import { Stream } from './Stream.js';
import { ChatHelpers, HelperWorkHead, useHelperWork } from './ChatHelpers.js';
import { personLine } from '../../core/person-text.js';
import { firstCouncilDeckId, readsOnPage } from '../../core/council-deck.js';
import { councilRoute, isCouncilRoute } from '../../core/council-page.js';
import { CouncilsSurface } from './CouncilsPage.js';
import { headroomOf } from '../../core/headroom.js';
import { useCallsNow } from '../use-calls-now.js';

/**
 * THE PHONE'S SHELL — the owner, 2026-10-30: "The mobile ui only need the workspace selector, workstation dashboard, agent
 * chat (with chat stream) and a mobile friendly file browser and viewer with upload support. I need to be able to take
 * photos and attach as file to the chat as well." And 2026-10-11: no terminals, and none of the desktop's docked panels.
 * And 2026-11-12 (Tynn #652): "I should have full chat stream and work streams as slideable panels and ability answer any
 * FTQ." One column, thumb-sized:
 *
 *  - `MobileWorkspaces`: All, then each workspace by name — how many agents, how many wait on you, asleep said;
 *  - `MobileShell` (the dashboard): the loud `● REMOTE — <host>` badge, NEEDS YOU answerable in place (a question form
 *    too), the AGENTS with their state word; narrowed to the picked workspace, which also offers its Files;
 *  - `MobileAgent`: three panels swiped between — the agent list, the desktop chat's rows, the desktop work stream — what
 *    it waits on you for, and a composer that takes a photo with the camera, picks from the gallery, or attaches a file;
 *  - `MobileFiles` / `MobileFileView`: a folder for the thumb, Upload and Take photo into it; markdown rendered, code as
 *    text, an image as an image, a PDF to open.
 *
 * `null` is "not heard yet" (a skeleton); `[]` is a sentence. Before the welcome there is `MobilePair`; a dropped socket is
 * a Reconnecting bar over the last screen, never the pairing form.
 */

type Workspace = { id: string; path: string; name?: string | undefined; asleep?: boolean | undefined };

export interface MobileAgentsSection {
    /** `null` until the first snapshot. */
    rows: readonly AgentRow[] | null;
    onOpen: (agentId: string) => void;
}

/** Something this screen did was refused for lack of control: who has it, and what takes it. */
export interface PhoneControl { refusal: string; driver: string | null; onTakeControl: () => void; onDismiss: () => void }

export interface MobileShellProps {
    host: string;
    locked: boolean;
    /** The host's last refusal of something this screen did (a write without the baton, changes blocked there). */
    refusal: string | null;
    /** It was for lack of control: who has it, and the button that takes it (Tynn #1728). */
    control?: PhoneControl | null;
    /** The last answer waits for its agent, which the person stopped (Tynn #1771). */
    kept?: KeptAnswerProps | null | undefined;
    /** `null` until the first snapshot arrived. */
    items: readonly DeckItem[] | null;
    answering: string | null;
    /** The last approval the host would not take (Tynn #1255): its card says why, and holds the note again. */
    refusedAnswer?: RefusedAnswer | null | undefined;
    onAnswer: (item: DeckItem, optionId: string, note?: string) => unknown;
    /** A question with options, multi-select or free text, answered on the phone: the desktop's own form and call. */
    onAnswerForm?: ((item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]) => void) | undefined;
    /** What was written in a question no longer asked, to its agent as a message (Tynn #1250). */
    onTell?: ((item: DeckItem, text: string) => void) | undefined;
    onDisconnect: () => void;
    /** The agents (dashboard); absent when the app does not offer it. */
    agents?: MobileAgentsSection | undefined;
    /** The host's workspaces, so a workspace is drawn by its name, not its id; absent or `null` = ids as given. */
    workspaces?: readonly Workspace[] | null | undefined;
    /** The workspace the dashboard is narrowed to; `null` = all. Absent = no selector. */
    selectedWorkspace?: string | null | undefined;
    onSelectWorkspace?: ((workspaceId: string | null) => void) | undefined;
    /** A picked workspace's Files. */
    onOpenFiles?: ((workspaceId: string) => void) | undefined;
    /** The councils (Tynn #867), at an address of theirs. */
    onOpenCouncils?: ((route: string) => void) | undefined;
    /** What is pinned for the person (Tynn #1611): a button with its own count, where the host shows its pins. */
    onOpenPinned?: (() => void) | undefined;
    onOpenDeployment?: ((workspaceId: string) => void) | undefined;
    onOpenCompliance?: ((workspaceId: string) => void) | undefined;
    /** The socket dropped and the phone is dialing again: said over this screen. */
    reconnecting?: boolean | undefined;
    /** Just paired with a PIN: how to keep Genie on this phone, once (Tynn #752); absent/`null` = not now. */
    keep?: MobileKeepProps | null | undefined;
}

const TONE: Record<'ok' | 'warn' | 'bad' | 'muted' | 'cool', string> = {
    ok: 'text-[var(--success)]',
    warn: 'text-[var(--warning)]',
    bad: 'text-[var(--danger)]',
    muted: 'text-[var(--fg-4)]',
    // Cooling (core/session.ts COOLING_MS): its own colour, not Working's green nor Idle's grey.
    cool: 'text-[var(--sky-400)]',
};

const BUTTON = 'rounded-lg border border-[var(--border-1)] px-3 py-2 text-sm font-medium active:bg-[var(--bg-2)]';
/** A thumb's target (Tynn #652): at least 44 px each way. */
const TOUCH = 'min-h-11 min-w-11';
/** A question form on the phone: its options, notes and Answer at least 44 px tall; the notes at 16 px, so iOS does not zoom. */
const QUESTION_TOUCH = '[&_button]:min-h-11 [&_textarea]:min-h-11 [&_textarea]:text-[16px]';
/** With the kit's own `color="blue"`: a background given here loses to the kit's grey in the dark theme. */
const PRIMARY = 'rounded-lg px-4 py-2.5 text-sm font-medium active:opacity-80 disabled:opacity-60';

/**
 * EVERY PHONE SCREEN SCROLLS INSIDE ITSELF (the owner, 2026-11-01: "it won't scroll at all so I am stuck"). The page is
 * the desktop's, whose DOCUMENT never scrolls (genie#1290: `html { overflow: hidden }`, `body, #root { overflow: clip }`).
 * A screen that grew past the phone (`min-h-dvh`) was clipped with nothing to scroll. So a screen is exactly one dynamic
 * viewport tall (`dvh`: it follows the address bar and, with `interactive-widget=resizes-content`, the keyboard), its bars
 * keep their height, and ONE bounded flex child scrolls: `min-h-0` gives it a height, and `overscroll-contain` keeps a
 * pull at the top from becoming the browser's pull-to-refresh or rubber-banding the page. `touch-action` stays the
 * browser's own (`auto`): an overflow scroller gets native momentum on iOS 13+ and Android, and pinch and sideways pans
 * (a wide table in a markdown file) keep working.
 */
const SCREEN = 'flex h-dvh flex-col overflow-hidden bg-[var(--bg-0)] text-[var(--fg-1)]';
const SCROLL = 'min-h-0 flex-1 overflow-y-auto overscroll-contain';
/** Below the last row: clear of the home indicator. */
const SAFE_BOTTOM = 'pb-[max(0.75rem,env(safe-area-inset-bottom))]';
/** The top bar clears the status bar and notch: the installed app draws under them (black-translucent, viewport-fit=cover). */
const SAFE_TOP = 'pt-[max(0.75rem,env(safe-area-inset-top))]';

/** The bar a dropped connection shows while the phone dials again. */
function Reconnecting() {
    return (
        <p data-mobile-reconnecting role="status" className="flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--warning)]/10 px-4 py-2 text-xs text-[var(--warning)]">
            <Icon name="loader" size="xs" className="animate-spin" />
            Reconnecting…
        </p>
    );
}

export function MobileShell({ host, locked, refusal, control = null, kept = null, items: reportedItems, answering, refusedAnswer, onAnswer, onAnswerForm, onTell, onDisconnect, agents, workspaces: registeredWorkspaces, selectedWorkspace: requestedWorkspace = null, onSelectWorkspace, onOpenFiles, onOpenCouncils, onOpenPinned, onOpenDeployment, onOpenCompliance, reconnecting = false, keep = null }: MobileShellProps) {
    const hibernated = new Set((registeredWorkspaces ?? []).filter((workspace) => workspace.asleep === true).map((workspace) => workspace.id));
    const workspaces = registeredWorkspaces?.filter((workspace) => !hibernated.has(workspace.id)) ?? registeredWorkspaces;
    const selectedWorkspace = requestedWorkspace !== null && hibernated.has(requestedWorkspace) ? null : requestedWorkspace;
    const items = reportedItems?.filter((item) => item.listed === undefined && (item.workspaceId === null || item.whileAsleep === true || !hibernated.has(item.workspaceId))) ?? reportedItems;
    const activeRows = agents?.rows?.filter((row) => !hibernated.has(row.workspaceId)) ?? agents?.rows;
    const wsLabel = (id: string | null): string | null => (id === null ? null : workspaceLabel(workspaces, id));
    const shownItems = items === null || selectedWorkspace === null ? items : items.filter((i) => i.workspaceId === selectedWorkspace);
    const shownRows = activeRows == null || selectedWorkspace === null ? activeRows ?? null : activeRows.filter((row) => row.workspaceId === selectedWorkspace);
    return (
        <div data-mobile="shell" className={SCREEN}>
            <header className={`flex shrink-0 items-center gap-3 border-b border-[var(--border-1)] bg-[var(--bg-0)] px-4 pb-3 ${SAFE_TOP}`}>
                <span className="size-5 rounded-[5px] bg-gradient-to-br from-[var(--brand-grad-from)] via-[var(--brand-grad-via)] to-[var(--brand-grad-to)]" aria-hidden />
                <span data-remote-badge className="truncate rounded-md bg-[var(--warning)]/15 px-2 py-0.5 font-mono text-xs font-semibold tracking-wide text-[var(--warning)]">● REMOTE — {host}</span>
                <span className="flex-1" />
                <Button size="xs" type="button" data-action="disconnect" onClick={onDisconnect} className="rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-xs">Disconnect</Button>
            </header>

            {reconnecting ? <Reconnecting /> : null}
            {locked ? (
                <p data-locked className="shrink-0 border-b border-[var(--border-1)] px-4 py-2 text-xs text-[var(--warning)]">Changes are blocked on {host}: every change from here is refused until somebody there allows them again. You can still look.</p>
            ) : null}
            {locked ? null : <OnlyLookLine className="shrink-0 border-b border-[var(--border-1)] px-4 py-2" />}
            {control ? <RemoteRefusalBar {...control} needsBaton touch /> : refusal ? (
                <p data-refusal className="shrink-0 border-b border-[var(--border-1)] px-4 py-2 text-xs text-[var(--danger)]">{refusal}</p>
            ) : null}
            {kept ? <KeptAnswer {...kept} touch /> : null}

            {onSelectWorkspace && workspaces ? (
                <MobileWorkspaces workspaces={workspaces} agents={agents?.rows ?? []} items={items ?? []} selected={selectedWorkspace} onSelect={onSelectWorkspace} />
            ) : null}

            <main data-mobile-scroll className={`${SCROLL} flex flex-col gap-3 px-4 pt-3 ${SAFE_BOTTOM}`}>
                {keep ? <MobileKeep {...keep} /> : null}
                {selectedWorkspace !== null && (onOpenFiles || onOpenDeployment || onOpenCompliance) ? (
                    <div className="flex flex-wrap gap-2">
                        {onOpenFiles ? (
                            <Button size="xs" labelClassName="contents" type="button" data-action="open-files" onClick={() => onOpenFiles(selectedWorkspace)} className={`${BUTTON} flex items-center gap-2`}>
                                <Icon name="folder-open" size="sm" />
                                Files in {wsLabel(selectedWorkspace)}
                            </Button>
                        ) : null}
                        {onOpenDeployment ? (
                            <Button size="xs" labelClassName="contents" type="button" data-action="open-deployment" onClick={() => onOpenDeployment(selectedWorkspace)} className={`${BUTTON} flex items-center gap-2`}>
                                <Icon name="rocket" size="sm" />
                                Deployment
                            </Button>
                        ) : null}
                        {onOpenCompliance ? (
                            <Button size="xs" labelClassName="contents" type="button" data-action="open-compliance" onClick={() => onOpenCompliance(selectedWorkspace)} className={`${BUTTON} flex items-center gap-2`}>
                                <Icon name="scale" size="sm" />
                                Compliance
                            </Button>
                        ) : null}
                    </div>
                ) : null}
                <div className="flex items-center gap-2">
                    <h1 className="mr-auto text-sm font-semibold">Needs you</h1>
                    {onOpenPinned ? <OpenPinned hibernated={hibernated} onOpen={onOpenPinned} /> : null}
                    {onOpenCouncils ? <Button type="button" size="sm" icon="vote" data-action="open-councils" onClick={() => onOpenCouncils(councilRoute())} className={TOUCH}>Councils</Button> : null}
                </div>
                {shownItems === null ? (
                    <div data-mobile-items="loading" className="flex flex-col gap-2" aria-busy>
                        <div className="h-16 animate-pulse rounded-xl bg-[var(--bg-2)]" />
                        <div className="h-16 animate-pulse rounded-xl bg-[var(--bg-2)]" />
                    </div>
                ) : shownItems.length === 0 ? (
                    <p data-mobile-items="clear" className="py-4 text-center text-[13px] text-[var(--fg-3)]">Nothing needs you.</p>
                ) : (
                    <ul data-mobile-items={shownItems.length} className="flex flex-col gap-3">
                        {shownItems.map((item) => (
                            <li key={firstCouncilDeckId(item.id)} data-mobile-item={item.id} className="rounded-xl border border-[var(--border-1)] bg-[var(--bg-1)] p-3">
                                <NeedsYou item={item} onOpenCouncils={onOpenCouncils} host={host} answering={answering} refused={refusedAnswer} onAnswer={onAnswer} onAnswerForm={onAnswerForm} onTell={onTell} label={item.agentName ?? wsLabel(item.workspaceId)} workspace={wsLabel(item.workspaceId)} />
                            </li>
                        ))}
                    </ul>
                )}
                {agents ? <MobileAgentList rows={shownRows} onOpen={agents.onOpen} workspaces={workspaces} /> : null}
            </main>
        </div>
    );
}

/** One thing waiting on you: an inline question as the Deck's own card; a form or a forwarded one names where to answer. */
function NeedsYou({ item, onOpenCouncils, host, answering, refused, onAnswer, onAnswerForm, onTell, label, workspace }: { item: DeckItem; refused?: RefusedAnswer | null | undefined; onTell?: ((item: DeckItem, text: string) => void) | undefined; onOpenCouncils?: ((route: string) => void) | undefined; host: string; answering: string | null; onAnswer: (item: DeckItem, optionId: string, note?: string) => unknown; onAnswerForm?: ((item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]) => void) | undefined; label: string | null; workspace: string | null }) {
    // A form the phone can draw (it carries its questions) is answered here, with the desktop's own form (Tynn #652).
    const draft = useKeptAnswer(item.id);
    const read = questionRead(item, draft), says = useArrived(item);
    const questions = read.answer.kind === 'form' && onAnswerForm ? read.answer.questions ?? null : null;
    return (
        <>
            <div className="flex items-center gap-2 text-xs text-[var(--fg-3)]">
                {item.blocking ? <span className="size-2 rounded-full bg-[var(--warning)]" aria-label="blocking" /> : null}
                {/* Names only (Tynn #696): a workspace not known here is said by nothing rather than its id. */}
                <span className="font-medium text-[var(--fg-1)]">{personLine(label)}</span>
                <span className="font-mono">{personLine(workspace)}</span>
            </div>
            {item.answer.kind === 'inline' && (item.press !== undefined || item.answer.options.length === 0) ? (
                // The host's own work (Tynn #1616): nothing to write a note to, and its button says how far it is.
                <div className="mt-1 flex flex-col items-start gap-2 text-[13px]">
                    <p className="font-semibold">{personLine(item.title)}</p>
                    {says.why ? <p className="text-xs text-[var(--fg-2)] [overflow-wrap:anywhere]">{says.why}</p> : null}
                    {(says.lines ?? []).map((line, i) => <p key={i} data-deck-line="" className="flex flex-col text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{line.label ? <span className="font-medium text-[var(--fg-1)]">{line.label}</span> : null}<span>{line.text}</span></p>)}
                    <DeckPress item={item} onAnswer={onAnswer} className={TOUCH} />
                </div>
            ) : item.deploy ? (
                <DeployPlanCard item={item} plan={item.deploy} touch {...refusedOn(refused, item)} onAnswer={(it, optionId) => onAnswer(it, optionId)} />
            ) : item.answer.kind === 'inline' ? (
                <ApprovalCard key={item.request} keys={false} heldAs={heldAs(item)} compact={item.source === 'agent-question'} noNote={item.noNote} noteHint={item.noteHint} {...refusedOn(refused, item)} approval={{ question: item.title, options: item.answer.options, why: whyBesides(says, refused) }} lines={says.lines} weights={item.weights && { item: item.id, members: item.weights }} answering={answering} onAnswer={(optionId, note) => onAnswer(item, optionId, note)} />
            ) : (
                <p className="mt-1 text-[13px]">{personLine(read.title)}</p>
            )}
            {isCouncilRoute(item.link) && onOpenCouncils ? <Button type="button" size="sm" icon="vote" data-mobile-council={item.id} onClick={() => onOpenCouncils(item.link!)} className={`mt-2 ${TOUCH}`}>{readsOnPage(item) ? 'Read it' : 'Open'}</Button> : null}
            {questions ? (
                <KeptAway><div data-mobile-question={item.id} className={`mt-2 ${QUESTION_TOUCH}`}>
                    {/* The Deck's rules (Tynn #1250): an update never takes the form, a question that left keeps what was written. */}
                    <QuestionForm key={item.id} item={item} answering={answering} onSubmit={(selections, notes, images, older) => (images ? onAnswerForm?.(older ?? item, selections, notes, images) : onAnswerForm?.(older ?? item, selections, notes))} showHeaders={questions.length > 1}
                        {...(draft ? { initial: draft } : {})} onDraft={(d) => keepAnswer(item.id, d)} onLetGo={() => letAnswerGo(item.id)} onTell={onTell && item.agentId !== null ? (text) => onTell(item, text) : undefined} />
                </div></KeptAway>
            ) : item.answer.kind === 'form' ? (
                <p data-mobile-elsewhere={host} className="mt-2 flex items-center gap-1.5 text-xs text-[var(--fg-3)]">
                    <Icon name="list-checks" size="xs" />
                    {item.answer.fields} questions — answer them on {host}’s screen.
                </p>
            ) : null}
            {item.answer.kind === 'elsewhere' ? (
                <p data-deck-elsewhere={item.answer.host} className="mt-2 text-xs text-[var(--fg-3)]">
                    Raised on <span className="font-mono text-[var(--fg-2)]">{item.answer.host}</span>, and it has to be answered there.
                </p>
            ) : null}
        </>
    );
}

/** The way to the pins (Tynn #1611), with how many there are: a count of its own, never part of what needs the person. */
function OpenPinned({ hibernated, onOpen }: { hibernated: ReadonlySet<string>; onOpen: () => void }) {
    const { pins, problem } = usePinned();
    if (pins === null && problem === null) return null;
    const shown = pinsShown(pins ?? [], hibernated), fresh = pinsFresh(shown);
    return (
        <Button type="button" size="sm" icon="pin" data-action="open-pinned" onClick={onOpen} className={TOUCH}>
            Pinned
            {problem !== null ? <span role="img" aria-label="The pins cannot be read" className="ml-1.5 text-[var(--danger)]"><Icon name="triangle-alert" size="xs" /></span>
                : shown.length > 0 ? <span data-pins-count={shown.length} data-pins-fresh={fresh ? '' : undefined} className={`ml-1.5 rounded-full px-1.5 font-mono text-[11px] leading-[17px] ${fresh ? 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--violet-400)]' : 'bg-[var(--bg-2)] text-[var(--fg-2)]'}`}>{shown.length}</span> : null}
        </Button>
    );
}

/** WHAT IS PINNED, on the phone (Tynn #1611): the window's own Pinned tab as the whole screen, its buttons a thumb's size. */
export function MobilePinned({ workspaces, onBack, reconnecting = false }: { workspaces: readonly Workspace[] | null | undefined; onBack: () => void; reconnecting?: boolean }) {
    const { pins, problem } = usePinned();
    return (
        <div data-mobile="pinned" className={SCREEN}>
            <header className={`flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] px-4 pb-3 ${SAFE_TOP}`}>
                <Button size="xs" type="button" data-action="back" onClick={onBack} className={`${TOUCH} shrink-0 whitespace-nowrap text-sm text-[var(--fg-3)]`}>← back</Button>
                <h1 className="text-sm font-semibold">Pinned</h1>
            </header>
            {reconnecting ? <Reconnecting /> : null}
            <main className={`flex min-h-0 flex-1 flex-col [&_button]:min-h-11 ${SAFE_BOTTOM}`}>
                {pins === null && problem === null ? <div aria-busy className="m-4 h-16 animate-pulse rounded-xl bg-[var(--bg-2)]" />
                    : <PinnedTab onPhone hibernated={new Set((workspaces ?? []).filter((w) => w.asleep === true).map((w) => w.id))} />}
            </main>
        </div>
    );
}

/** THE COUNCILS on the phone (Tynn #867): the desktop's page, as the whole screen. */
export function MobileCouncils(props: Parameters<typeof CouncilsSurface>[0] & { onLeave: () => void }) {
    return <div data-mobile="councils" className={`${SCREEN} ${SAFE_TOP}`}><CouncilsSurface {...props} /></div>;
}

export interface MobileWorkspacesProps {
    workspaces: readonly Workspace[];
    agents: readonly AgentRow[];
    items: readonly DeckItem[];
    selected: string | null;
    onSelect: (workspaceId: string | null) => void;
}

/** The value of the All tab; workspace ids are never empty, so it cannot collide with one. */
const ALL_WORKSPACES = '';

/**
 * THE WORKSPACE SELECTOR: a row of chips to thumb through — All, then each workspace with its agents and what waits.
 * react-fancy Tabs in the pills variant, not Buttons (the owner, 2026-11-01: "those should not be buttons, it's a menu"):
 * each is role="tab", the one in view aria-selected.
 */
export function MobileWorkspaces({ workspaces: registered, agents, items, selected: requested, onSelect }: MobileWorkspacesProps) {
    const workspaces = registered.filter((w) => w.asleep !== true);
    const selected = requested !== null && registered.some((w) => w.id === requested && w.asleep) ? null : requested;
    return (
        <nav data-mobile-workspaces aria-label="Workspaces" className="shrink-0 overflow-x-auto overscroll-x-contain border-b border-[var(--border-1)] px-4 py-2">
            <Tabs variant="pills" activeTab={selected ?? ALL_WORKSPACES} onTabChange={(id) => onSelect(id === ALL_WORKSPACES ? null : id)}>
                <Tabs.List className="w-max gap-1">
                    <Tabs.Tab value={ALL_WORKSPACES} data-mobile-ws="all" className="shrink-0 px-3 text-sm">All</Tabs.Tab>
                    {workspaces.map((w) => {
                        const count = agents.filter((a) => a.workspaceId === w.id).length;
                        const waiting = items.filter((i) => i.workspaceId === w.id).length;
                        return (
                            <Tabs.Tab key={w.id} value={w.id} data-mobile-ws={w.id} className="flex shrink-0 items-center gap-1.5 px-3 text-sm">
                                <span>{w.name ?? workspaceLabel(workspaces, w.id)}</span>
                                <span className="font-mono text-[11px] text-[var(--fg-4)]">{count}</span>
                                {waiting > 0 ? <span data-mobile-ws-waiting={w.id} className="rounded-full bg-[var(--warning)] px-1.5 text-[11px] font-semibold text-black">{waiting}</span> : null}
                            </Tabs.Tab>
                        );
                    })}
                </Tabs.List>
            </Tabs>
        </nav>
    );
}

/** THE AGENTS, as the Dashboard sees them (§4.1's words: Working / Idle / Waiting on you / Broken / Unreachable), one row each; tap to open. */
export function MobileAgentList({ rows, onOpen, workspaces, current = null }: { rows: readonly AgentRow[] | null; onOpen: (agentId: string) => void; workspaces?: readonly Workspace[] | null | undefined; /** The agent open now (the panels' list): ringed. */ current?: string | null | undefined }) {
    return (
        <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">Agents</h2>
            {rows === null ? (
                <div data-mobile-agents="loading" className="flex flex-col gap-2" aria-busy>
                    <div className="h-12 animate-pulse rounded-xl bg-[var(--bg-2)]" />
                    <div className="h-12 animate-pulse rounded-xl bg-[var(--bg-2)]" />
                </div>
            ) : rows.length === 0 ? (
                <p data-mobile-agents="none" className="py-2 text-[13px] text-[var(--fg-3)]">No agents yet. Add one on {'the desktop'}; it shows here the moment it exists.</p>
            ) : (
                <>
                    <div data-mobile-chips className="flex flex-wrap gap-2 text-xs text-[var(--fg-3)]">
                        {summaryChips(rows).map((c) => <span key={c.state} data-chip={c.state} className="rounded-md bg-[var(--bg-2)] px-2 py-0.5">{c.label}</span>)}
                    </div>
                    <ul data-mobile-agents={rows.length} className="flex flex-col gap-2">
                        {rows.map((r) => {
                            const status = statusOf(r);
                            return (
                                <li key={r.id}>
                                    <Button size="xs" labelClassName="contents" type="button" data-mobile-agent={r.id} data-state={r.state} {...(r.id === current ? { 'data-mobile-agent-open': 'true' } : {})} onClick={() => onOpen(r.id)} className={`flex min-h-11 w-full flex-col gap-1 rounded-xl border bg-[var(--bg-1)] p-3 text-left active:bg-[var(--bg-2)] justify-start items-stretch ${r.id === current ? 'border-[var(--primary)]' : 'border-[var(--border-1)]'}`}>
                                        <span className="flex items-center gap-2 text-[13px]">
                                            <span className="font-medium">{r.name}</span>
                                            <ProviderLogo provider={r.provider} />
                                            <span className="ml-auto font-mono text-[11px] text-[var(--fg-4)]">{workspaceLabel(workspaces, r.workspaceId)}</span>
                                        </span>
                                        <span className="flex items-baseline gap-2 text-xs">
                                            <span className={`font-medium ${TONE[status.tone]}`}>{status.word}</span>
                                            {status.detail ? <span className="truncate text-[var(--fg-3)]" {...(status.title ? { title: status.title } : {})}>{status.detail}</span> : null}
                                        </span>
                                    </Button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}
        </section>
    );
}

export interface MobileAgentProps {
    /** To one place of its workspace's Deployment, from a card in the chat (Tynn #883). */
    onOpenDeployment?: ((placeId: string) => void) | undefined;
    /** `null` while the host has not answered. */
    detail: AgentDetail | null;
    /** What is in the box when it opens: written for the person, who sends it (Tynn #867). */
    draft?: string | undefined;
    /** The draft is in the box, which keeps it from here on. */
    onDraftTaken?: (() => void) | undefined;
    /** What the host will do with it while it does not run, from its row (Tynn #1164). */
    coming?: ComingAgent | null | undefined;
    sending: boolean;
    onBack: () => void;
    /** The message, and the photos/files attached to it (the chat's own attach path on the host). What became of it: one that failed stays in the box; nothing returned = sent. */
    onSend: (text: string, files: File[], sendId?: string) => void | Promise<ChatSendOutcome>;
    /** What this page sent and the host's rows do not have yet (Tynn #1718); its owner keeps it, so it outlives this agent's page. */
    sends?: SendGrace | undefined;
    onStart: () => unknown;
    /** Claude Code did not start (Tynn #1220): the one button of its card. */
    onFixStart?: ((fix: StartFix) => Promise<StartFixAnswer>) | undefined;
    /** Its Tynn key on that machine no longer works (Tynn #1289): the one button of its line. */
    onRenewTynnKey?: ((revokeUnused: boolean) => Promise<RenewTynnKeyAnswer>) | undefined;
    /** Whose value of a setting is used, the host's or Tynn's (Tynn #1005). */
    onSettleSync?: SettleSync | undefined;
    /** Yes or no to what came for it from elsewhere (Tynn #1277). */
    onDecideSync?: SettleSync | undefined;
    /** What of these only the computer's owner may press (Tynn #1832). */
    tynnOwnersOnly?: boolean | undefined;
    /** The machine Genie runs on, by name: where a signed-out Claude Code is signed in again (Tynn #1220). */
    hostName?: string | undefined;
    /** Whether it has full control of that machine (core/full-control.ts): a one-workspace guest's may not change it (Tynn #1226). Absent = it has. */
    fullControl?: boolean | undefined;
    /** This phone only reads: the reason is shown, with nothing to press. */
    readOnly?: boolean | undefined;
    /** Resume now (Tynn #794): open this agent's provider login at once, while its rate limit holds it. */
    onResumeLimit: () => unknown;
    /** What this agent waits on you for — answerable here. */
    needs?: readonly DeckItem[] | undefined;
    /** The last answer the host would not take (Tynn #1255): its card is back, and says why. */
    refusedAnswer?: RefusedAnswer | null | undefined;
    answering?: string | null | undefined;
    onAnswer?: ((item: DeckItem, optionId: string, note?: string) => unknown) | undefined;
    /** Why the last send did not land, in words (the message and its files are kept to send again). */
    sendRefusal?: string | null | undefined;
    /** Refused for lack of control (Tynn #1728): said with its button here, or under the message it was, which then takes control and goes. */
    control?: PhoneControl | null | undefined;
    /** The last answer waits for this agent, which the person stopped (Tynn #1771). */
    kept?: KeptAnswerProps | null | undefined;
    reconnecting?: boolean | undefined;
    /** A question form answered here (the desktop's QuestionForm and call). */
    onAnswerForm?: ((item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]) => void) | undefined;
    /** What was written in a question no longer asked, to its agent as a message (Tynn #1250). */
    onTell?: ((item: DeckItem, text: string) => void) | undefined;
    /** The agent list, the first panel. */
    agents?: MobileAgentsSection | undefined;
    workspaces?: readonly Workspace[] | null | undefined;
    /** The panel it opens on; absent = the chat. */
    initialPanel?: MobilePanel | undefined;
    /** A tool row's whole output, asked of the host when the row is opened (the desktop Stream's). */
    loadToolOutput?: ((toolCallId: string) => Promise<ToolOutputReply>) | undefined;
    /** Read one image a sent message kept, from the host (Tynn #642): the chat panel's pills, as on the desktop. */
    loadAttachment?: ((attachmentId: string) => Promise<AttachmentReply>) | undefined;
    /** The messages from before the rows the phone is sent (Tynn #1254). Absent = those rows are all the chat has. */
    older?: PhoneOlder | undefined;
    /** Why the chat could not be read, with its Retry (Tynn #1260). */
    readProblem?: AgentReadProblem | undefined;
}

/** A picked photo or file before it is sent: a chip, removable. */
export function PendingAttachments({ files, onRemove }: { files: readonly { name: string; size: number }[]; onRemove: (index: number) => void }) {
    if (files.length === 0) return null;
    return (
        <ul data-pending-attachments className="flex flex-wrap gap-2">
            {files.map((f, i) => (
                <li key={`${f.name}-${i}`} data-pending-attachment={f.name} className="flex items-center gap-1.5 rounded-full bg-[var(--bg-2)] py-1 pl-3 pr-1 text-xs">
                    <Icon name="paperclip" size="xs" />
                    <span className="max-w-[10rem] truncate">{f.name}</span>
                    <span className="font-mono text-[10px] text-[var(--fg-4)]">{f.size >= 1024 * 1024 ? `${(f.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`}</span>
                    <Button size="xs" labelClassName="contents" type="button" data-action="remove-attachment" aria-label={`Remove ${f.name}`} onClick={() => onRemove(i)} className="rounded-full p-1 active:bg-[var(--bg-3)]">
                        <Icon name="x" size="xs" />
                    </Button>
                </li>
            ))}
        </ul>
    );
}

/** No links out of the phone's chat yet: a file, agent or workspace pill reads as its words. */
const NO_ROWS: AgentDetail['rows'] = [];
const PHONE_CHAT_REFS: ChatRefs = { files: false, agents: [], workspaces: [] };

/** The three panels' tabs: an icon and one short word each. */
const PANEL_TABS: Record<MobilePanel, { icon: string; label: string }> = {
    agents: { icon: 'users', label: 'Agents' },
    chat: { icon: 'message-square', label: 'Chat' },
    work: { icon: 'activity', label: 'Work' },
};

/** A key pressed while typing (the composer, a question's note) or on a tab is that control's, never a panel change. */
const typingIn = (target: EventTarget | null): boolean =>
    target instanceof Element && target.closest('textarea, input, select, [contenteditable="true"], [role="tab"]') !== null;

/** A touch that starts in something that scrolls sideways (code, a wide table) or is typed into is that thing's, not a swipe. */
function ownsSideways(target: EventTarget | null, stop: Element): boolean {
    for (let el = target instanceof Element ? target : null; el && el !== stop; el = el.parentElement) {
        if (el.matches('textarea, input, select, pre, table')) return true;
        if (el.scrollWidth > el.clientWidth + 1 && typeof getComputedStyle === 'function') {
            const x = getComputedStyle(el).overflowX;
            if (x === 'auto' || x === 'scroll') return true;
        }
    }
    return false;
}

/**
 * ONE AGENT on the phone (Tynn #652; the owner, 2026-11-12: "I should have full chat stream and work streams as slideable
 * panels and ability answer any FTQ. I also need the ability to attach files and use my camera."). Three panels, swiped
 * between (or the tabs, or the arrow keys):
 *
 *  - AGENTS: every agent with its state word, tap to open one;
 *  - CHAT: the desktop chat's own rows (`ChatMessages`, over the thread `chatThreadFrom` derives on the desktop);
 *  - WORK: the desktop's work stream (`Stream`), its tool rows and all.
 *
 * Under the chat and the work: what this agent waits on you for — an inline question as the Deck's card, a form as the
 * desktop's QuestionForm — and the composer: words, a photo from the CAMERA, from the GALLERY, or any file. Not running:
 * Start instead of the composer. No terminal, ever (the owner, 2026-10-11).
 *
 * Only the panel in view is drawn, so the screen keeps its one bounded scroller (mobile-scroll.test.tsx).
 */
export function MobileAgent({ detail, kept = null, coming: comingSaid = null, sending, onBack, onSend, sends, onStart, onFixStart, onRenewTynnKey, onSettleSync, onDecideSync, tynnOwnersOnly = false, hostName, fullControl = true, readOnly = false, onResumeLimit, needs = [], refusedAnswer, answering = null, onAnswer, onAnswerForm, onTell, sendRefusal = null, control = null, reconnecting = false, agents, workspaces, initialPanel = 'chat', loadToolOutput, loadAttachment, onOpenDeployment, older, readProblem, draft = '', onDraftTaken }: MobileAgentProps) {
    const [pending, setPending] = useState<File[]>([]);
    // THE UNSENT MESSAGE STAYS (Tynn #1159, #1718): in the chat, from the press on, with why it was not sent. `unsent` = words that
    // came back into the box, which is then on screen though the agent is not running.
    const [text, setText] = useState(draft);
    const [unsent, setUnsent] = useState(draft !== '');
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { if (draft !== '') onDraftTaken?.(); }, []);
    const [ownSends] = useState(() => new SendGrace(() => {}));
    const grace = sends ?? ownSends;
    const [, setSent] = useState(0);
    useEffect(() => {
        const off = grace.subscribe(() => setSent((n) => n + 1));
        return () => { off(); grace.unbox(); };
    }, [grace]);
    // The box is empty: sent, or the person took out what was in it (core/send-grace.ts `boxDone`).
    const boxOf = detail?.agent.id, empty = text.trim() === '' && pending.length === 0;
    useEffect(() => { if (empty && boxOf !== undefined) grace.boxDone(boxOf); }, [empty, boxOf, grace]);
    const onSendRef = useRef(onSend);
    onSendRef.current = onSend;
    const deliver = (h: HeldSend, leaves: () => void): Promise<ChatSendOutcome> => {
        const lost = h.attachments?.find((a) => !a.file);
        if (lost) return Promise.resolve({ kind: 'failed', reason: `${lost.name} could not be kept. Press Edit and attach it again.` });
        leaves();
        return Promise.resolve(onSendRef.current(h.text, (h.attachments ?? []).map((a) => a.file!), h.id)).then((o) => o ?? { kind: 'sent' as const });
    };
    const up = detail?.session?.running === true;
    const [panel, setPanel] = useState<MobilePanel>(initialPanel);
    const [selectedRow, setSelectedRow] = useState<string | null>(null);
    // The helper opened (Tynn #1426): its report and its own steps, on the work page.
    const [opened, setOpened] = useState<{ agentId: string; id: string } | null>(null);
    // Of this agent alone: another one's page never shows it.
    const helper = opened !== null && opened.agentId === detail?.agent.id ? opened.id : null;
    const helped = useHelperWork(detail?.rows ?? NO_ROWS, helper, detail?.session?.helpers);
    const openHelper = (id: string) => { if (detail) setOpened({ agentId: detail.agent.id, id }); setPanel('work'); };
    const touchFrom = useRef<{ x: number; y: number } | null>(null);
    const chatScroll = useRef<HTMLElement | null>(null);
    const { on: following, follow, scrolled, hold } = useFollowEnd(chatScroll);
    const place = useRef<Place>([]);
    const agentRows = agents?.rows ?? null;
    // Keyed on what the thread reads of the agents (ids, names, fidelity), not on the snapshot's array, which is new
    // whenever any agent's status changes (genie#1340) — as the desktop chat keys it.
    const agentsKey = chatAgentsKey(agentRows ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const thread = useMemo(() => (detail ? chatThreadFrom(detail, detail.agent.id, agentRows ?? [], Date.now, undefined, null, older?.pages) : null), [detail, agentsKey, older?.pages]);
    // A plan's limit reading in the ledger: its costs read as API prices, in the plan (Tynn #747).
    const detailOnPlan = useMemo(() => (detail ? headroomOf(detail.rows) !== null : false), [detail]);
    const calls = useCallsNow(detail?.session ?? null, detail?.agent.fidelity);
    // One row from the press to the end, as on the desktop (core/sent-rows.ts).
    const mine = thread ? grace.held(thread.agentId) : [];
    const messages = thread ? withSends<ChatThreadMessage>(thread, mine) : [];
    const arrived = thread ? [...sentRows(thread, mine).keys()].join(' ') : '';
    useEffect(() => { if (arrived !== '') grace.arrived(arrived.split(' ')); }, [arrived, grace]);
    const startedSince = useStartedSince(mine, up);
    // Following the end of the chat, as the desktop's does: new words come into view unless you scrolled up to read.
    useLayoutEffect(() => {
        const el = chatScroll.current;
        if (!el) return;
        if (follow()) return;
        // OLDER MESSAGES ABOVE (Tynn #1254): the one being read stays where it is, as on the desktop (reader-place.ts).
        const moved = movedBy(el, place.current);
        if (Math.abs(moved) >= 1) el.scrollTop += moved;
        place.current = messagesInView(el);
    }, [messages, panel, thread?.earlierLoading, thread?.earlierProblem, thread?.beginning]);
    const { place: sentPlace, look: lookForSent, show: showSent } = useSentPlace(chatScroll, messages, detail?.session?.running === true && (detail.session.turnState === 'working' || detail.session.pendingApproval !== null), thread?.answered);
    if (!detail) {
        return (
            <div data-mobile-agent-view="loading" className={SCREEN} aria-busy>
                <div data-mobile-scroll className={`${SCROLL} flex flex-col px-4 pb-4 ${SAFE_TOP}`}>
                    <Button size="xs" type="button" data-action="back" onClick={onBack} className={`${TOUCH} shrink-0 whitespace-nowrap self-start text-xs text-[var(--fg-3)]`}>← back</Button>
                    <div className="mt-4 h-6 w-40 animate-pulse rounded-md bg-[var(--bg-2)]" />
                </div>
            </div>
        );
    }
    // A session that has ended is still here, with what it ended on: only one that runs is running (Tynn #1220).
    const running = up;
    // The list's own word for it (Tynn #1164); the row can lag a session that runs.
    const coming = comingSaid && detail.session?.running !== true ? comingStatus(comingSaid).cell : null;
    // Its last turn failed, or it never got through its start: the list's word, never the green one.
    /** Stopped by its provider, and it goes on with its next message (Tynn #1804): said, and no fault. */
    const goesOn = !coming && detail.session?.providerStop?.next === 'goes-on' && detail.session.turnState !== 'working';
    const broken = !coming && !goesOn && detail.session?.turnState === 'failed';
    /** Claude Code did not start: the desktop chat's own card, above the composer where it is always in view. */
    const start = coming ? null : detail.session?.failure?.start ?? null;
    const heldWords = detail.refusal && detail.refusalHeld === true ? detail.refusal : coming && comingSaid?.phase !== 'not-started' && !detail.refusal ? coming.detail : null;
    // SIGNED OUT is put right on the machine Genie runs on, whose browser opens the sign-in page, and what is that machine's own
    // takes full control of it: said by its name, never a button here that could only refuse.
    const instead = start && hostName ? insteadOnPhone(start, hostName, readOnly ? 'look' : fullControl ? 'all' : 'workspace') : undefined;
    // One way to start it: the card's own, and none on a phone that only reads.
    const startHere = !running && !readOnly && !comingSaid?.now && !(panel === 'chat' && start && (onFixStart || instead));
    // Held by its provider's limit (Tynn #794): the same words as every surface, and Resume now.
    const held = limitWords(detail.session?.limit);
    /** Any other failure, as the desktop's chat says it (Tynn #1220): the header has only the word. A limit has its own line. */
    const failed = (goesOn || (broken && detail.session?.failure)) && !start && !held ? chatContext(detail) : null;
    const step = (s: -1 | 0 | 1) => { if (s !== 0) setPanel((p) => panelAfter(p, s)); };
    const pick = (e: ChangeEvent<HTMLInputElement>) => {
        const files = e.currentTarget.files ? [...e.currentTarget.files] : [];
        if (files.length > 0) setPending((p) => [...p, ...files]);
        e.currentTarget.value = '';
    };
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const typed = String(new FormData(e.currentTarget).get('text') ?? '');
        const files = pending;
        if (sending || (typed.trim().length === 0 && files.length === 0)) return;
        // In the chat from here on, whatever becomes of it: the box is empty at once.
        const said = typed.trim();
        grace.send(detail.agent.id, said, { seen: seenNow(thread, said), attachments: files.map((file, i) => ({ id: `${i}`, name: file.name, file })), deliver });
        setUnsent(false);
        setText('');
        setPending([]);
    };
    const attach = 'flex size-11 cursor-pointer items-center justify-center rounded-full border border-[var(--border-1)] active:bg-[var(--bg-2)]';
    const sendActions: SendActions = {
        onUndo: (id) => {
            grace.undo(id, (h) => {
                const files = (h.attachments ?? []).flatMap((a) => (a.file ? [a.file] : []));
                if (h.text.trim() === '' && files.length === 0) return false;
                setUnsent(true);
                setText((t) => (t.trim() === '' ? h.text : `${h.text}\n${t}`));
                setPending((p) => [...files, ...p]);
                return 'box';
            });
        },
        onSendNow: (id) => { grace.sendNow(id, deliver); },
        onNotSent: (id, reason) => { grace.notSent(id, reason); },
        onRemove: (id) => { grace.undo(id); },
    };
    return (
        <div
            data-mobile-agent-view={detail.agent.id}
            data-mobile-panels={panel}
            className={SCREEN}
            onKeyDown={(e) => {
                if (typingIn(e.target)) return;
                if (e.key === 'ArrowRight') step(1);
                else if (e.key === 'ArrowLeft') step(-1);
            }}
            onTouchStart={(e) => {
                const t = e.touches[0];
                touchFrom.current = t && !ownsSideways(e.target, e.currentTarget) ? { x: t.clientX, y: t.clientY } : null;
            }}
            onTouchEnd={(e) => {
                const from = touchFrom.current;
                touchFrom.current = null;
                const t = e.changedTouches[0];
                if (from && t) step(swipeStep(t.clientX - from.x, t.clientY - from.y));
            }}
        >
            <header className={`flex shrink-0 items-center gap-3 border-b border-[var(--border-1)] px-4 pb-2 ${SAFE_TOP}`}>
                <Button size="xs" type="button" data-action="back" onClick={onBack} className={`${TOUCH} shrink-0 whitespace-nowrap pr-2 text-sm text-[var(--fg-3)]`}>← back</Button>
                <span className="truncate text-sm font-semibold">{detail.agent.name}</span>
                <ProviderLogo provider={detail.agent.provider} />
                <TynnSyncMark sync={detail.tynnSync} />
                <span data-running={running && !broken ? 'true' : 'false'} className={`ml-auto font-mono text-[11px] ${coming ? (coming.tone === 'bad' ? 'text-[var(--danger)]' : 'text-[var(--fg-3)]') : broken ? 'text-[var(--danger)]' : running ? 'text-[var(--success)]' : 'text-[var(--fg-4)]'}`}>{coming ? coming.word : broken ? 'broken' : running ? 'running' : 'not running'}</span>
            </header>
            {/* THE PANELS' TABS — react-fancy Tabs (a menu, not buttons: the owner, 2026-11-01), thumb-sized. */}
            <nav data-mobile-panel-tabs aria-label="Panels" className="shrink-0 border-b border-[var(--border-1)] px-2 py-1">
                <Tabs variant="pills" activeTab={panel} onTabChange={(id) => setPanel(id as MobilePanel)}>
                    <Tabs.List className="w-full gap-1">
                        {MOBILE_PANELS.map((p) => (
                            <Tabs.Tab key={p} value={p} data-mobile-panel-tab={p} className="flex min-h-11 flex-1 items-center justify-center gap-1.5 px-2 text-sm">
                                <Icon name={PANEL_TABS[p].icon} size="sm" />
                                <span>{PANEL_TABS[p].label}</span>
                                {p === 'chat' && needs.length > 0 ? <span data-mobile-needs-count={needs.length} className="rounded-full bg-[var(--warning)] px-1.5 text-[11px] font-semibold text-black">{needs.length}</span> : null}
                            </Tabs.Tab>
                        ))}
                    </Tabs.List>
                </Tabs>
            </nav>
            {reconnecting ? <Reconnecting /> : null}
            <TynnKeyStrip key={detail.agent.id} state={detail.tynnKey} onRenew={readOnly ? undefined : onRenewTynnKey} ownersOnly={tynnOwnersOnly} className="px-4 py-2" touch={TOUCH} />
            <TynnSyncStrip key={`${detail.agent.id} sync`} agentId={detail.agent.id} sync={detail.tynnSync} onSettle={readOnly ? undefined : onSettleSync} onDecide={readOnly ? undefined : onDecideSync} ownersOnly={tynnOwnersOnly} className="px-4 py-2" touch={TOUCH} />
            {kept ? <KeptAnswer {...kept} touch /> : null}
            {/* Said once: a refused message in sight says it itself, with the same button. */}
            {control && !(panel === 'chat' && grace.held(detail.agent.id).some((h) => h.stage === 'refused' && h.reason === control.refusal)) ? <RemoteRefusalBar {...control} needsBaton touch /> : null}
            {heldWords ? <StartHeld words={heldWords} spin={detail.refusalHeld === true || comingSaid?.phase === 'starting' || comingSaid?.phase === 'ending'} className="shrink-0 border-b border-[var(--border-1)] px-4 py-2" />
                : detail.refusal ? <p data-refusal className="shrink-0 border-b border-[var(--border-1)] px-4 py-2 text-xs text-[var(--danger)]">{detail.refusal}</p> : null}
            {held ? (
                <div data-mobile-limit className="flex shrink-0 items-center gap-3 border-b border-[var(--border-1)] px-4 py-2 text-xs">
                    <span className="text-[var(--warning)]" {...(limitTitle(detail.session?.limit) ? { title: limitTitle(detail.session?.limit)! } : {})}>Paused · {held}</span>
                    {readOnly ? null : <HostButton action="agent.resume-limit" of={detail.agent.id} size="xs" type="button" data-action="resume-limit" run={onResumeLimit} className={`${TOUCH} ml-auto rounded-lg border border-[var(--border-1)] px-2.5 font-medium`}>Resume now</HostButton>}
                </div>
            ) : null}
            {panel === 'agents' ? (
                <main data-mobile-panel="agents" data-mobile-scroll className={`${SCROLL} flex flex-col gap-2 px-4 py-3 ${SAFE_BOTTOM}`}>
                    <MobileAgentList rows={agentRows ?? []} onOpen={(id) => agents?.onOpen(id)} workspaces={workspaces} current={detail.agent.id} />
                </main>
            ) : panel === 'chat' ? (
                <main
                    ref={(el) => { chatScroll.current = el; }}
                    data-mobile-panel="chat"
                    data-mobile-scroll
                    onScroll={(e) => {
                        const el = e.currentTarget;
                        place.current = scrolled(el) ? [] : messagesInView(el);
                        lookForSent();
                        // At the top (or pulled past it, where a phone bounces): the page before comes in.
                        if (!following.current && el.scrollTop <= 0) older?.showEarlier();
                    }}
                    // A BLOCK scroller, as the desktop chat's (Tynn #862; the owner, 2026-11-18: "the chat can't be scrolled
                    // on mobile"). It was a flex column: its one child, the log, shrank to the scroller's height (its
                    // `min-h-full` floor) and `justify-end` pushed whatever did not fit out through the TOP, where no scroll
                    // reaches — scrollHeight equalled clientHeight. In a block, `min-h-full` is a floor the log grows past,
                    // downward, into the scroll; a short chat still sits at the bottom.
                    className={`${SCROLL} relative`}
                >
                    {sentPlace ? (
                        // Of no height, at the scroller's top wherever it stands: the messages do not move for it.
                        <div data-sent-place-layer="" className="pointer-events-none sticky top-2 z-20 flex h-0 items-start justify-center">
                            <SentPlaceLine place={sentPlace} touch onShow={() => { following.current = false; showSent(); if (chatScroll.current) place.current = messagesInView(chatScroll.current); }} />
                        </div>
                    ) : null}
                    {!thread?.loaded && readProblem ? <AgentReadState name={thread?.name ?? 'This agent'} problem={readProblem} what="chat" /> : !thread?.loaded && messages.length === 0 ? (
                        // Its history is still on its way (Tynn #659 `rowsPending`): loading, never "Nothing yet.", which
                        // says the agent has no conversation.
                        <p data-mobile-chat-loading="" aria-busy className="py-4 text-center text-[13px] text-[var(--fg-3)]">Loading the chat…</p>
                    ) : messages.length === 0 && thread?.earlierProblem === undefined ? (
                        <p className="py-4 text-center text-[13px] text-[var(--fg-3)]">Nothing yet.</p>
                    ) : (
                        <div data-chat-log="" className="flex min-h-full min-w-0 flex-col justify-end gap-3 px-3 py-3 text-[14px] [overflow-wrap:anywhere]">
                            <ChatEarlier thread={thread} undrawn={0} behind={thread?.earlier === true} onShow={() => older?.showEarlier()} onRetry={older?.retry} touch />
                            <ChatMessages messages={messages} thread={thread} refs={PHONE_CHAT_REFS} mailOnly={thread?.fidelity === 'observed'} loadAttachment={loadAttachment} onHold={(draw) => { hold(draw); if (chatScroll.current) place.current = following.current ? [] : messagesInView(chatScroll.current); }} onOpenHelper={openHelper} onOpenDeployment={onOpenDeployment} sendActions={sendActions} startedSince={startedSince} startRefusal={detail.refusalHeld === true ? null : detail.refusal} touch />
                            <ChatActivityLine activity={thread?.activity} />
                        </div>
                    )}
                </main>
            ) : (
                <main data-mobile-panel="work" data-mobile-scroll className={`${SCROLL} flex flex-col`}>
                    {helped && helper ? <HelperWorkHead id={helper} work={helped} onLeave={() => setOpened(null)} /> : null}
                    <div className="min-h-0 flex-1">
                        <Stream
                            only={helped?.steps}
                            rows={detail.rows}
                            calls={calls}
                            lanes={null}
                            at={null}
                            selectedId={selectedRow}
                            onSelect={setSelectedRow}
                            agentName={detail.agent.name}
                            onPlan={detailOnPlan}
                            live={detail.session?.running === true && detail.session.turnState === 'working'}
                            loadToolOutput={loadToolOutput}
                        />
                    </div>
                </main>
            )}
            {panel === 'chat' && start ? (
                <section data-mobile-start-failure="" className="max-h-[50dvh] shrink-0 overflow-y-auto overscroll-contain border-t border-[var(--danger)] px-4 py-3 [&_button]:min-h-11 [&_button]:px-4 [&_button]:text-sm">
                    <StartFailureCard key={detail.agent.id} failure={start} onFix={readOnly ? undefined : onFixStart} instead={instead} />
                </section>
            ) : null}
            {panel === 'chat' && failed ? (
                <section data-mobile-failure="" className={`flex max-h-[40dvh] shrink-0 items-start gap-2 overflow-y-auto overscroll-contain border-t px-4 py-3 text-[13px] [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:px-4 [&_button]:text-sm ${goesOn ? 'border-[var(--warning)] text-[var(--warning)]' : 'border-[var(--danger)] text-[var(--danger)]'}`}>
                    <FailureLine context={failed} agentId={detail.agent.id} onFresh={onFixStart && !readOnly ? () => onFixStart('new-conversation') : undefined} />
                </section>
            ) : null}
            {panel !== 'agents' && needs.length > 0 ? (
                <section data-mobile-waiting className="flex max-h-[40dvh] shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain border-t border-[var(--warning)]/40 bg-[var(--warning)]/5 px-4 py-3">
                    <h2 className="text-xs font-semibold text-[var(--warning)]">Waiting on you</h2>
                    {needs.map((item) => (
                        <div key={firstCouncilDeckId(item.id)} data-mobile-item={item.id}>
                            <NeedsYou item={item} host={detail.agent.name} answering={answering} refused={refusedAnswer} onAnswer={(i, o, n) => onAnswer?.(i, o, n)} onAnswerForm={onAnswerForm} onTell={onTell} label={null} workspace={null} />
                        </div>
                    ))}
                </section>
            ) : null}
            {/* What its helpers are doing (Tynn #1426), right above the box; a chat read at its end stays there as the panel grows. */}
            {panel === 'chat' ? <ChatHelpers agentId={detail.agent.id} helpers={detail.session?.helpers} phone onOpen={openHelper} onDrawn={follow} /> : null}
            {panel !== 'agents' && (running || unsent || startHere || readOnly) ? (
                <footer className="shrink-0 border-t border-[var(--border-1)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                    <OnlyLookLine className="mb-2" />
                    {running || unsent ? (
                        <LookOff><form data-mobile-composer onSubmit={submit} className="flex flex-col gap-2">
                            {sendRefusal ? <p data-send-refusal className="text-xs text-[var(--danger)]">{sendRefusal}</p> : null}
                            <PendingAttachments files={pending} onRemove={(i) => setPending((p) => p.filter((_, j) => j !== i))} />
                            <textarea name="text" rows={2} aria-label={`Message ${detail.agent.name}`} placeholder={`Tell ${detail.agent.name} what to do next`} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2 text-[16px]"
                                value={text}
                                onChange={(e) => { setText(e.target.value); }}
                                onKeyDown={(e) => {
                                    // A hardware keyboard only (Tynn issue #697): on a touch keyboard Enter stays a new line, and Send is the button.
                                    if (!hasHardwareKeyboard()) return;
                                    if (composerKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, sendKeyNow()) !== 'send') return;
                                    e.preventDefault();
                                    e.currentTarget.form?.requestSubmit();
                                }} />
                            <div className="flex items-center gap-2">
                                <label className={attach} aria-label="Take a photo">
                                    <Icon name="camera" size="sm" />
                                    <input type="file" accept="image/*" capture="environment" data-attach="camera" className="hidden" onChange={pick} />
                                </label>
                                <label className={attach} aria-label="Choose photos">
                                    <Icon name="image" size="sm" />
                                    <input type="file" accept="image/*" multiple data-attach="gallery" className="hidden" onChange={pick} />
                                </label>
                                <label className={attach} aria-label="Attach a file">
                                    <Icon name="paperclip" size="sm" />
                                    <input type="file" multiple data-attach="file" className="hidden" onChange={pick} />
                                </label>
                                <span className="flex-1" />
                                <Button size="xs" color="blue" type="submit" data-action="send-prompt" disabled={sending} className={`${PRIMARY} min-h-11`}>{sending ? 'Sending…' : 'Send'}</Button>
                            </div>
                        </form></LookOff>
                    ) : null}
                    {!startHere ? null : <HostButton action="agent.start" of={detail.agent.id} during={detail.session?.startedAt} size="xs" color="blue" type="button" data-action="start-agent" run={onStart} className={`w-full min-h-11 ${unsent ? 'mt-2 ' : ''}${PRIMARY}`}>Start {detail.agent.name}</HostButton>}
                </footer>
            ) : null}
        </div>
    );
}

/** Where a workspace's repositories run, on the phone (Tynn #883): the same page on a screen of its own. */
export function MobileDeployment({ workspaceName, onBack, reconnecting = false, children }: { workspaceName: string; onBack: () => void; reconnecting?: boolean; children: ReactNode }) {
    return (
        <div data-mobile-deployment="" className={SCREEN}>
            <header className={`flex shrink-0 flex-wrap items-center gap-x-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] px-4 pb-3 ${SAFE_TOP}`}>
                <Button size="xs" type="button" data-action="back" onClick={onBack} className="py-1 pr-2 text-sm text-[var(--fg-3)]">← back</Button>
                <h1 className="text-sm font-semibold">Deployment</h1>
                <span className="min-w-0 truncate text-sm text-[var(--fg-3)]">{workspaceName}</span>
            </header>
            {reconnecting ? <Reconnecting /> : null}
            <main data-mobile-scroll className={`${SCROLL} ${SAFE_BOTTOM}`}>{children}</main>
        </div>
    );
}

/** What applies in a workspace, on the phone (Tynn #518): the desktop page's own body on a screen of its own. */
export function MobileCompliance({ workspaceName, onBack, reconnecting = false, children }: { workspaceName: string; onBack: () => void; reconnecting?: boolean; children: ReactNode }) {
    return (
        <div data-mobile-compliance="" className={SCREEN}>
            <header className={`flex shrink-0 flex-wrap items-center gap-x-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] px-4 pb-3 ${SAFE_TOP}`}>
                <Button size="xs" type="button" data-action="back" onClick={onBack} className="shrink-0 whitespace-nowrap py-1 pr-2 text-sm text-[var(--fg-3)]">← back</Button>
                <h1 className="text-sm font-semibold">Compliance</h1>
                <span className="min-w-0 truncate text-sm text-[var(--fg-3)]">{workspaceName}</span>
                <p className="w-full pt-1 text-xs text-[var(--fg-3)]">What applies, what's open. Genie never certifies anything.</p>
            </header>
            {reconnecting ? <Reconnecting /> : null}
            <main data-mobile-scroll className={`${SCROLL} px-4 pt-3 ${SAFE_BOTTOM}`}>{children}</main>
        </div>
    );
}

export interface MobileFilesProps {
    workspaceName: string;
    /** The folder shown, workspace-relative; `''` = the root. */
    path: string;
    /** `null` until read. */
    entries: readonly TreeNode[] | null;
    onOpen: (entry: TreeNode) => void;
    onUp: () => void;
    onBack: () => void;
    /** Absent: this phone may only look. */
    onUpload?: ((files: File[]) => void) | undefined;
    /** What is being sent right now, in words (`Sending photo.jpg — 40%`); `false` = nothing. */
    uploading: string | false;
    /** The last upload's outcome in words. */
    outcome: string | null;
    error?: string | null | undefined;
}

/** A WORKSPACE'S FILES for the thumb: Up, folders first, tap to open; Upload and Take photo land in this folder. */
export function MobileFiles({ workspaceName, path, entries, onOpen, onUp, onBack, onUpload, uploading, outcome, error = null }: MobileFilesProps) {
    const pick = (e: ChangeEvent<HTMLInputElement>) => {
        const files = e.currentTarget.files ? [...e.currentTarget.files] : [];
        if (files.length > 0) onUpload?.(files);
        e.currentTarget.value = '';
    };
    return (
        <div data-mobile-files={path} className={SCREEN}>
            <header className={`flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] px-4 pb-3 ${SAFE_TOP}`}>
                <Button size="xs" type="button" data-action="back" onClick={onBack} className="shrink-0 whitespace-nowrap py-1 pr-2 text-sm text-[var(--fg-3)]">← back</Button>
                <span className="truncate text-sm font-semibold">{workspaceName}</span>
                <span className="truncate font-mono text-xs text-[var(--fg-3)]">/{path}</span>
            </header>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-1)] px-4 py-2">
                {path !== '' ? (
                    <Button size="xs" labelClassName="contents" type="button" data-action="up" onClick={onUp} className={`${BUTTON} flex items-center gap-1.5`}><Icon name="corner-left-up" size="xs" />Up</Button>
                ) : null}
                <span className="flex-1" />
                {onUpload ? <>
                <label className={`${BUTTON} flex cursor-pointer items-center gap-1.5`}>
                    <Icon name="upload" size="xs" />Upload
                    <input type="file" multiple data-action="upload" className="hidden" onChange={pick} disabled={uploading !== false} />
                </label>
                <label className={`${BUTTON} flex cursor-pointer items-center gap-1.5`}>
                    <Icon name="camera" size="xs" />Take photo
                    <input type="file" accept="image/*" capture="environment" data-action="upload-photo" className="hidden" onChange={pick} disabled={uploading !== false} />
                </label>
                </> : <OnlyLookLine />}
            </div>
            {uploading !== false ? <p data-uploading role="status" className="shrink-0 px-4 py-2 text-xs text-[var(--fg-2)]">{uploading}</p> : null}
            {outcome ? <p data-upload-outcome className="shrink-0 px-4 py-2 text-xs text-[var(--fg-3)]">{outcome}</p> : null}
            {error ? <p data-refusal className="shrink-0 px-4 py-2 text-xs text-[var(--danger)]">{error}</p> : null}
            <main data-mobile-scroll className={`${SCROLL} flex flex-col ${SAFE_BOTTOM}`}>
                {entries === null ? (
                    <div data-mobile-files-loading className="flex flex-col gap-2 p-4" aria-busy>
                        <div className="h-11 animate-pulse rounded-lg bg-[var(--bg-2)]" />
                        <div className="h-11 animate-pulse rounded-lg bg-[var(--bg-2)]" />
                    </div>
                ) : entries.length === 0 ? (
                    <p data-mobile-files-empty className="py-6 text-center text-[13px] text-[var(--fg-3)]">This folder is empty.</p>
                ) : (
                    <ul className="flex flex-col">
                        {entries.map((e) => (
                            <li key={e.id}>
                                <Button size="xs" labelClassName="contents" type="button" data-file-entry={e.id} data-kind={e.type} onClick={() => onOpen(e)} className="flex min-h-12 w-full items-center gap-3 border-b border-[var(--border-1)] px-4 py-2 text-left text-[14px] active:bg-[var(--bg-2)] justify-start">
                                    <Icon name={e.type === 'folder' ? 'folder' : 'file'} size="sm" className={e.type === 'folder' ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'} />
                                    <span className="min-w-0 flex-1 truncate">{e.label}</span>
                                    {e.type === 'folder' ? <Icon name="chevron-right" size="xs" className="text-[var(--fg-4)]" /> : null}
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
            </main>
        </div>
    );
}

export type MobilePreview =
    | { kind: 'markdown'; text: string }
    | { kind: 'text'; text: string }
    | { kind: 'image'; url: string }
    | { kind: 'pdf'; url: string }
    | { kind: 'other'; url: string | null }
    | { kind: 'error'; reason: string };

/** ONE FILE on the phone: markdown rendered, code as text (wrapping), an image fitted to the screen, a PDF to open. */
export function MobileFileView({ path, preview, onBack }: { path: string; preview: MobilePreview | null; onBack: () => void }) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return (
        <div data-mobile-file-view={path} className={SCREEN}>
            <header className={`flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-0)] px-4 pb-3 ${SAFE_TOP}`}>
                <Button size="xs" type="button" data-action="back" onClick={onBack} className="shrink-0 whitespace-nowrap py-1 pr-2 text-sm text-[var(--fg-3)]">← back</Button>
                <span className="truncate text-sm font-semibold">{name}</span>
            </header>
            <main data-mobile-scroll className={`${SCROLL} overflow-x-auto ${SAFE_BOTTOM}`}>
                {preview === null ? (
                    <div data-preview="loading" className="m-4 h-40 animate-pulse rounded-lg bg-[var(--bg-2)]" aria-busy />
                ) : preview.kind === 'markdown' ? (
                    <div data-preview="markdown" className="px-4 py-3 text-[15px]"><ChatProse text={preview.text} /></div>
                ) : preview.kind === 'text' ? (
                    <pre data-preview="text" className="whitespace-pre-wrap break-words px-4 py-3 font-mono text-[12px] leading-relaxed">{preview.text}</pre>
                ) : preview.kind === 'image' ? (
                    <img data-preview="image" src={preview.url} alt={name} className="mx-auto max-h-[85dvh] max-w-full object-contain p-2" />
                ) : preview.kind === 'pdf' ? (
                    <div data-preview="pdf" className="flex flex-col items-center gap-3 p-6 text-center text-[13px] text-[var(--fg-3)]">
                        <Icon name="file-text" size="lg" />
                        {/* A blob: object URL (createObjectURL, the PWA's https origin): react-fancy 5.72.0+ accepts it in Button's link form. */}
                        <Button size="xs" color="blue" href={preview.url} target="_blank" rel="noreferrer" data-action="open-pdf" className={PRIMARY}>Open {name}</Button>
                        <span>It opens in this phone’s own PDF viewer.</span>
                    </div>
                ) : preview.kind === 'other' ? (
                    <div data-preview="other" className="flex flex-col items-center gap-3 p-6 text-center text-[13px] text-[var(--fg-3)]">
                        <span>No preview for this kind of file.</span>
                        {preview.url ? <Button size="xs" href={preview.url} download={name} data-action="download" className={BUTTON}>Download</Button> : null}
                    </div>
                ) : (
                    <p data-preview="error" className="p-4 text-[13px] text-[var(--danger)]">{preview.reason}</p>
                )}
            </main>
        </div>
    );
}

/** A remembered phone dialing its host — opened from the home screen, or back from sleep. Never the PIN form. */
export function MobileConnecting({ host }: { host: string }) {
    return (
        <div data-mobile="connecting" role="status" className={SCREEN}>
            <div data-mobile-scroll className={`${SCROLL} flex flex-col px-6 ${SAFE_TOP} ${SAFE_BOTTOM}`}>
                {/* `my-auto`, not `justify-center` on the scroller: centred while it fits, and when it does not, it overflows
                    downward where it can be scrolled to — a centred overflow spills off the TOP, out of reach. */}
                <div className="my-auto flex flex-col items-center gap-3 py-6">
                    <span className="size-10 rounded-[10px] bg-gradient-to-br from-[var(--brand-grad-from)] via-[var(--brand-grad-via)] to-[var(--brand-grad-to)]" aria-hidden />
                    <p className="flex items-center gap-2 text-sm"><Icon name="loader" size="sm" className="animate-spin" />Connecting to <span className="font-mono">{host}</span>…</p>
                    <p className="text-center text-xs text-[var(--fg-3)]">It must be on and on your tailnet. This keeps trying on its own.</p>
                </div>
            </div>
        </div>
    );
}

/** The machine is locked and lets no paired phone in (Tynn #1351): why, where that is undone, and that the phone comes back by itself. */
export function MobileLocked({ lockedOut }: { lockedOut: LockedOut }) {
    return (
        <div data-mobile="locked" role="status" className={SCREEN}>
            <div data-mobile-scroll className={`${SCROLL} flex flex-col px-6 ${SAFE_TOP} ${SAFE_BOTTOM}`}>
                <div className="my-auto flex flex-col items-center gap-4 py-6"><LockedOutPanel lockedOut={lockedOut} device="phone" touch /></div>
            </div>
        </div>
    );
}

export interface MobilePairProps {
    /** The page's own origin — where the socket is. Shown, never typed. */
    host: string;
    refusal: string | null;
    connecting: boolean;
    onConnect: (input: { pin: string; label: string }) => void;
    /** The PIN was right; the host's screen is asking "Pair this device?" until `expiresAt` (q_8c07b142). */
    waiting?: { readonly expiresAt: number } | null | undefined;
    /** The clock, for tests; absent = the real one, ticking while it waits. */
    now?: number | undefined;
}

export function MobilePair({ host, refusal, connecting, onConnect, waiting = null, now: fixedNow }: MobilePairProps) {
    const now = useNow(waiting !== null, fixedNow);
    const ownName = typeof navigator === 'undefined' ? 'phone' : deviceLabelFromUserAgent(navigator.userAgent);
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onConnect({ pin: String(data.get('pin') ?? ''), label: String(data.get('label') ?? '') });
    };
    return (
        <div data-mobile="pair" className={SCREEN}>
            {/* The keyboard takes half a small phone: the form scrolls, so Connect is always reachable above it. */}
            <div data-mobile-scroll className={`${SCROLL} flex flex-col px-6 ${SAFE_TOP} ${SAFE_BOTTOM}`}>
                <div className="my-auto flex flex-col items-center gap-4 py-6">
                    <span className="size-10 rounded-[10px] bg-gradient-to-br from-[var(--brand-grad-from)] via-[var(--brand-grad-via)] to-[var(--brand-grad-to)]" aria-hidden />
                    <h1 className="text-base font-semibold">Pair with <span className="font-mono">{host}</span></h1>
                    <p className="text-center text-[13px] text-[var(--fg-3)]">Type the PIN that machine shows under Settings → Workstation → Remote access. It is good for two minutes.</p>
                    <form onSubmit={submit} className="flex w-full max-w-xs flex-col gap-3">
                        <Input name="pin" inputMode="numeric" autoComplete="one-time-code" placeholder="482913" aria-label="PIN" className="text-center font-mono text-lg tracking-[0.3em]" />
                        <Input name="label" defaultValue={ownName} aria-label="This device’s name" />
                        {waiting ? (
                            // Visible progress, never a spinner that says nothing: what it waits for, where, and how long is left.
                            <p data-mobile-waiting="" role="status" className="text-center text-xs text-[var(--fg-2)]">{`Press Allow on ${host} to finish pairing · ${timeLeftWords(waiting.expiresAt - now)}`}</p>
                        ) : null}
                        {refusal ? <p data-refusal className="text-xs text-[var(--danger)]">{refusal}</p> : null}
                        <Button size="xs" color="blue" type="submit" disabled={connecting || waiting !== null} className="rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-60">{waiting ? 'Waiting for Allow…' : connecting ? 'Connecting…' : 'Connect'}</Button>
                    </form>
                </div>
            </div>
        </div>
    );
}
