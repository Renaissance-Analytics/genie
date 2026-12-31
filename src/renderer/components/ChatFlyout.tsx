import { HostButton } from './HostButton.js';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { accountLine, type MoveAfter } from '../../core/account-move.js';
import type { MoveHold } from '../../core/move-hold.js';
import type { SwitchWay } from '../../core/account-settings.js';
import { countRender } from '../render-count.js';
import { stableView } from '../stable-view.js';
import { providerOfProgramProblem } from '../../core/provider-program-words.js';
import { ProviderProgramChoice, type ProviderProgramChosen } from './ProviderProgramChoice.js';
import { ChatQueueBar } from './ChatQueueBar.js';
import { ChatPlanLine } from './ChatPlanLine.js';
import { ChatSwitchNow } from './ChatSwitchNow.js';
import { ChatHelperEnd, ChatHelpers } from './ChatHelpers.js';
import type { HelperView } from '../../core/helpers.js';
import { Button, Icon, PromptInput, Toast, browserPlatformHints, detectPlatform } from '@particle-academy/react-fancy';
import { ComposerFileLimit } from './ComposerFileLimit.js';
import { toHotkey, fancyPlatform } from '../hotkey-strings.js';
import { sendKeyHint } from '../../core/send-key.js';
import { SentAttachments } from './SentAttachments.js';
import type { AttachmentReply } from '../../core/thread-store.js';
import { useSendKey } from '../send-key-store.js';
import type { Approval } from '../../core/approval.js';
import { toPromptCmds, type ProviderCommand } from '../../core/provider-commands.js';
import { chatLinkTarget, type ChatRefs } from '../../core/chat-markup.js';
import { PinMessage } from './PinMessage.js';
import { ChatProse } from './ChatProse.js';
import { PERSON_MESSAGE, PERSON_TEXT } from '../prose-contain.js';
import { isTypingTarget } from '../../core/keys.js';
import { atThreadEnd, chatDockDrawnWidth, clampChatDockWidth, readChatDockWidth, writeChatDockWidth } from '../../core/chat-width.js';
import { useViewportWidth } from '../use-viewport-width.js';
import { useAnswerKeys } from '../approval-hold.js';
import { ApprovalCard, ApprovalMarker } from './ApprovalCard.js';
import type { Fidelity } from '../../core/dashboard-view.js';
import { CHAT_LIVE_LINES, chatWindowStart } from '../../core/chat-window.js';
import { personLine } from '../../core/person-text.js';
import { mailSubject, overloadRetryWords, waitingStepLabel, type ChatActivity, type ChatContext, type ChatMessage, type ChatWaitingOn } from '../../core/chat-view.js';
import { toolIcon } from '../../core/stream-view.js';
import { AgentReadLine, AgentReadState, type AgentReadProblem } from './AgentReadState.js';
import { ago } from '../../core/inbox-threads.js';
import { useNow } from '../use-now.js';
import { useFollowEnd } from '../follow-end.js';
import { messagesInView, movedBy, type Place } from '../reader-place.js';
import type { Attachment } from '../../core/prompt-content.js';
import type { ChatScope } from '../../core/chat-scope.js';
import { submitFromComposer, type ChatSendOutcome } from '../../core/chat-send.js';
import { seenLate, seenNow, sentRows, withSends } from '../../core/sent-rows.js';
import { SendGrace, holdsSend, putBackUndone, unsendOnEscape, type HeldFile, type HeldSend } from '../../core/send-grace.js';
import { takeBackQueued, type QueuedAction, type QueuedResolve } from '../../core/queued-withdraw.js';
import { ChatSendLine, useStartedSince, type SendActions } from './ChatHeldSend.js';
import { SentPlaceLine, useSentPlace } from './SentPlace.js';
import { draftFileCount, namePastedImages, PASTE_PILL_CHARS, type ComposerMeter } from '../../core/composer.js';
import { isEmptyDraft, keepChat, type ChatDraft, type ChatDraftFile } from '../../core/chat-drafts.js';
import type { ChatDraftKeeper } from '../../core/chat-draft-keeper.js';
import { draftChange, typingTail } from '../../core/typing-mirror.js';
import { applyChatInsert, type ChatInsert, type DraftHandle } from '../../core/plan-pill.js';
import { TurnStop, TurnStopPlace } from './TurnStop.js';
import { ProviderLogo, providerName } from './ProviderLogo.js';
import { FailureLine } from './FailureLine.js';
import { ChatNotSaved } from './ChatNotSaved.js';
import { ChatActivityLine, ChatRunning } from './ChatActivityLine.js';
import { StartFailureCard, type StartFixAnswer } from './StartFailureCard.js';
import { PutBackEntry } from './AgentSkills.js';
import type { CodexPutBack } from '../../core/codex-not-used.js';
import type { NotSaved, SaveAnswer } from '../../core/not-saved.js';
import type { StartFix } from '../../core/claude-start-failure.js';
import { StartHeld } from './StartHeld.js';
import { WorkspaceSwatch, useAgentColor, wsStyle } from '../workspace-colors.js';
import { ReplaceKeyButton } from './AccountKey.js';
import { DANGER_IN_DARK, WARNING_IN_DARK } from './button-tints.js';

/**
 * THE CHAT FLYOUT — the only place a human types to an agent.
 *
 * It replaces the Agent view's composer. There is exactly one composer in the application, and
 * a parked approval renders wherever it is — see `approvalPlacement`. One actionable rendering,
 * one marker, never two sets of buttons for one decision.
 *
 * ## Docked, always
 *
 * The owner, 2026-10-17: "get rid of the chat flyout and make the pinned chat be the only chat ux". The chat sits in the
 * dock: a gutter that starts *below* the view header — the header keeps its width and position, and the content
 * reflows into what is left (`Shell`, `core/dock.ts`). Nothing is overlaid. It stays until it is closed (its close
 * button, or ⌘J / Ctrl+J); `Esc` does not close it.
 *
 * **The person sets the width** by dragging the left edge (Tynn #798), and it is remembered; the content row's
 * reserve reads the same number, so the two never diverge.
 *
 * ## Not a `Drawer`
 *
 * Fancy has one, and it is the wrong component: a drawer implies a scrim, and a scrim is
 * precisely the thing a pin removes. A pinned panel that dimmed the work behind it would make
 * the pin pointless.
 */

/** One message as the chat draws it (`core/chat-view.ts`'s `ChatMessage`, its optional parts optional). */
export type ChatThreadMessage = Pick<ChatMessage, 'id' | 'from' | 'text' | 'delivered'> & Partial<Pick<ChatMessage, 'sendId' | 'send' | 'who' | 'at' | 'read' | 'attachments' | 'reason' | 'resend' | 'mailId' | 'mail' | 'waiting' | 'queued' | 'queuedForProvider' | 'queuedForStart' | 'queuedForReading' | 'queuedForUpdate' | 'queuedForBackground' | 'silentSince' | 'attachmentRefs' | 'promptId' | 'draftProblem' | 'draftHeld' | 'carried' | 'withdrawn' | 'unsure' | 'movingTo' | 'switchNamed' | 'queuedForReturn' | 'keptForStart' | 'putBackFrom' | 'switchedOff' | 'helper' | 'runsSince'>>;

export interface ChatThread {
    /** Tynn #1084: the account the agent is really on, and the one it moves to (core/account-move.ts). */
    account?: { readonly label: string; readonly movesTo?: string; readonly after?: MoveAfter; readonly whenQuiet?: true; readonly withWork?: true; readonly holds?: MoveHold; readonly restarting?: true; readonly stays?: string } | undefined;
    /** Tynn #1089: the active account ran out — the line, and under Ask me the account `Switch to` names. */
    activeOut?: { readonly words: string; readonly switchTo?: { readonly id: string; readonly label: string }; readonly back?: true; readonly failed?: true; readonly moveNow?: true; readonly calm?: true } | undefined;
    agentId: string;
    name: string;
    fidelity: Fidelity;
    /** `null` when the count could not be read — never `0`, which claims you are up to date. */
    unread: number | null;
    /** The transcript (`core/chat-view.ts`): message events only — no thought ever appears in chat. */
    messages: readonly ChatThreadMessage[];
    /** Sends the host has in a row that is no message here (`core/chat-view.ts`). */
    taken?: readonly string[] | undefined;
    /** Their newest message, once it was answered (core/chat-view.ts). */
    answered?: string | undefined;
    /** The line under the header — what the agent is doing, in the board's words; `null` = not read yet. */
    context?: ChatContext | null | undefined;
    /** The subject's own conversation is loaded (`core/chat-view.ts`); absent = not said, drawn as not loaded. */
    loaded?: boolean | undefined;
    /** Ledger rows lie before these messages (`core/chat-view.ts` chatTailStart): more history pages in on request. */
    earlier?: boolean | undefined;
    /** Older messages (Tynn #1252): a page on its way, why the last one did not come, and that the first message is here. */
    earlierLoading?: boolean | undefined;
    earlierProblem?: string | undefined;
    /** It did not because that machine's Genie is too old (Tynn #1254): no Try again. */
    earlierTooOld?: boolean | undefined;
    beginning?: boolean | undefined;
    /** The message still arriving (`core/chat-view.ts` arrivingMessageId): drawn progressively. Absent = all finished. */
    arriving?: string | null | undefined;
    /** What the agent is doing, for the chat's end (Tynn #1549, `core/chat-view.ts`). Absent = not said. */
    activity?: ChatActivity | null | undefined;
}

const CONTEXT_TONE = { ok: 'text-[var(--success)]', warn: 'text-[var(--warning)]', bad: 'text-[var(--danger)]', muted: 'text-[var(--fg-3)]', cool: 'text-[var(--sky-400)]' } as const;

/** `13:58` from epoch ms, in the local clock — only ever called with a real time. */
/** genie's tab mark: Genie's own gradient, the title bar's mark in small — the OS agent has no state to guess. */
export function GenieMark() {
    return <span data-genie-mark="" className="size-2 shrink-0 rounded-[2px] bg-gradient-to-br from-[var(--brand-grad-from)] via-[var(--brand-grad-via)] to-[var(--brand-grad-to)]" aria-hidden />;
}

/**
 * An agent's or a peer's reply, RENDERED (the owner): Markdown through Fancy's ContentRenderer, sanitised by default.
 * MEMOISED on its text: the chat re-rendered EVERY reply's Markdown on every push of a busy agent, which is many a second
 * (the owner, 2026-10-20: "severe UI lag like 3 seconds to show any text at all"). Only the reply that grew renders again.
 */
const ChatReply = memo(function ChatReply({ text, refs, streaming = false }: { text: string; refs: ChatRefs; streaming?: boolean }) {
    countRender('ChatReply');
    // With moic's markup (genie#1263, components/ChatProse.tsx): copy buttons on code and tables, <result> cards, pills.
    // `streaming`: this reply is still arriving (the thread's `arriving`), drawn progressively by react-fancy 5.68.
    return <ChatProse text={text} refs={refs} streaming={streaming} className="text-[13px] text-[var(--fg-2)]" />;
});

function clock(at: number): string {
    const d = new Date(at);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** A step running longer than this is worth interrupting: past it, the queued message shows how long it has run. */
export const WAITING_LONG_MS = 30_000;

/**
 * YOUR MESSAGE IS WAITING BEHIND A STEP (beta.33 item 21; the owner: three messages unanswered while moic ran one shell
 * command, "with nothing on screen saying why"). The owner's choice, FTQ q_91b3cddf — `Interrupt and send`: the current
 * turn ends (the Stop-this-turn path) and what waits runs next, in order.
 *
 * ONE COMPACT LINE (the owner, 2026-11-01: "I know the agent is busy, why is it showing me the tool call like that"): a
 * clock — queued — then the step as the Stream draws its kind (`toolIcon`) with a short label (`waitingStepLabel`: an MCP
 * call reads as its server, never its raw `mcp__` id), how long it has run only once that is long (`WAITING_LONG_MS`), and
 * the button. The sentence, the raw step and its start time are in the hover, for debugging. Without a way to stop the
 * turn here, the message is still marked queued, with no dead button. Hook-free: `now` comes from the caller.
 */
export function ChatWaiting({ id, agentName, waiting, now, onInterruptAndSend }: { id: string; agentName: string; waiting: ChatWaitingOn; now?: number | undefined; onInterruptAndSend?: (() => void) | undefined }) {
    const elapsed = waiting.since !== null && now !== undefined && now - waiting.since > WAITING_LONG_MS ? ago(waiting.since, now) : null;
    const hover = `Waiting — ${agentName} reads it when this step ends: ${waiting.step}${waiting.since !== null ? ` · running since ${clock(waiting.since)}` : ''}`;
    return (
        <div data-chat-waiting={id} title={hover} className="flex max-w-full items-center justify-end gap-1.5 text-[12px] text-[var(--fg-3)]">
            <span data-chat-waiting-icon="" role="img" aria-label="Queued" className="flex shrink-0 text-[var(--warning)]"><Icon name="clock" size="xs" /></span>
            <span className="flex shrink-0"><Icon name={toolIcon(waiting.kind)} size="xs" /></span>
            <span className="min-w-0 truncate">{waitingStepLabel(waiting.step)}</span>
            {elapsed !== null ? <span data-chat-waiting-elapsed="" className="shrink-0 tabular-nums">{elapsed}</span> : null}
            {onInterruptAndSend ? (
                <Button type="button" size="xs" color="amber" data-action="interrupt-and-send" data-message={id} title={`Stop ${agentName}'s current turn; what you sent runs next, in order`} onClick={() => onInterruptAndSend()} className="shrink-0">
                    Interrupt and send
                </Button>
            ) : null}
        </div>
    );
}

/** A turn with no output this long is worth stopping for what waits behind it (Tynn #699). */
export const QUEUED_SILENT_MS = 120_000;

/**
 * QUEUED BEHIND A SILENT TURN (Tynn #699: two messages read "waiting for the current turn to end" for 20 minutes behind
 * a turn that had said nothing since, and nothing on the row let the person act). Past `QUEUED_SILENT_MS` of silence,
 * `Send now (stop the current turn)` — the Interrupt-and-send path: the turn ends and what waits goes next, in order.
 * Without a way to stop the turn, only the words. Hook-free: `now` comes from the caller.
 */
export function ChatQueuedNote({ id, agentName, silentSince, now, onSendNow, actions }: { id: string; agentName: string; silentSince: number | null; now: number; onSendNow?: (() => void) | undefined; actions?: ReactNode }) {
    const silent = silentSince !== null && now - silentSince >= QUEUED_SILENT_MS;
    return (
        <span data-chat-queued={id} className="flex items-center justify-end gap-1.5 font-mono text-[11px] text-[var(--fg-3)]">
            <span>Queued · waiting for the current turn to end</span>
            {actions}
            {silent && onSendNow ? (
                <Button type="button" size="xs" color="amber" data-action="send-now" data-message={id} title={`${agentName} has shown nothing for ${ago(silentSince, now)}: stop its current turn and send what waits, in order`} onClick={() => onSendNow()} className="shrink-0 font-sans">
                    Send now (stop the current turn)
                </Button>
            ) : null}
        </span>
    );
}

/**
 * WITHDRAW AND EDIT ON A QUEUED MESSAGE (Tynn #843): small react-fancy buttons on the message's own Queued line, so
 * nothing below moves when they appear or go. Withdraw takes it out of the queue (the agent never gets it); Edit also puts
 * its words back in the composer. A withdrawn message keeps only Edit. Disabled while the host answers.
 */
export function ChatQueuedActions({ id, busy, withdrawn = false, onAction }: { id: string; busy: boolean; withdrawn?: boolean; onAction: (id: string, pressed: QueuedAction) => void }) {
    // The messages break long words anywhere, and a button would take that over ("Withdra/w", Tynn #1306).
    const button = 'h-auto shrink-0 whitespace-nowrap px-1 py-0 font-mono text-[11px]';
    return (
        <>
            {withdrawn ? null : <Button size="xs" variant="ghost" type="button" data-action="withdraw-queued" data-message={id} disabled={busy} title="Take it back: the agent never gets it" onClick={() => onAction(id, 'withdraw')} className={`${button} text-[var(--fg-1)]`}>Withdraw</Button>}
            <Button size="xs" variant="ghost" type="button" data-action="edit-queued" data-message={id} disabled={busy} title={withdrawn ? 'Put it back in the composer' : 'Take it back and put it in the composer to change'} onClick={() => onAction(id, 'edit')} className={`${button} text-[var(--fg-2)]`}>Edit</Button>
        </>
    );
}

function ChatQueuedNoteLive(props: Omit<Parameters<typeof ChatQueuedNote>[0], 'now'>) {
    const now = useNow(true);
    return <ChatQueuedNote {...props} now={now} />;
}

/** `ChatWaiting` with the time kept current, so how long the step has run appears once it is long. */
function ChatWaitingLive(props: Omit<Parameters<typeof ChatWaiting>[0], 'now'>) {
    const now = useNow(true);
    return <ChatWaiting {...props} now={now} />;
}

/**
 * A PIECE OF AGENTINBOX MAIL in the chat (beta.33 items 7 + 18; the owner: "I need to be able to see the context in
 * agentInbox deliveries … click an inbox post and have it open the agent inbox"). Who to whom and when, then a short
 * preview (2026-10-21: no longer the whole message) — an FTQ answer reads as its question's header, the option chosen and
 * the note, on one line. The head opens that
 * message in the AgentInbox; with nowhere to open it (the doctor window), it is plain text, never a dead button.
 * Hook-free, so a test can press it.
 */
export function ChatMailRow({ m, agentId, onOpenMail }: { m: ChatThreadMessage; agentId?: string | undefined; onOpenMail?: ((messageId: string) => void) | undefined }) {
    const head = (
        <>
            <Icon name="mail" size="xs" />
            <span>{m.from}</span>
            <span className="text-[var(--fg-4)]">· AgentInbox{m.at !== null && m.at !== undefined ? <> · <span data-chat-time={m.at}>{clock(m.at)}</span></> : null}</span>
        </>
    );
    const mailId = m.mailId ?? m.id;
    return (
        <div data-chat-message={m.id} data-who="mail" className="flex min-w-0 max-w-[94%] flex-col gap-1 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2">
            {onOpenMail ? (
                <Button size="xs" type="button" data-open-mail={mailId} title="Open this message in the AgentInbox" onClick={() => onOpenMail(mailId)} className="flex items-center gap-1.5 self-start font-mono text-[11px] text-[var(--violet-400)]">
                    {head}
                </Button>
            ) : (
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-[var(--violet-400)]">{head}</div>
            )}
            {agentId !== undefined ? <PinMessage id={m.id} agentId={agentId} who="mail" at={m.at} text={m.text} from={m.from} /> : null}
            </div>
            {/* A SHORT PREVIEW, not the message (the owner, 2026-10-21: "I don't need to see so much content, that is what the
                link to open it is for"): one plain line of it, at most two lines tall; the head opens it in full. */}
            <p data-mail-preview={m.id} className="line-clamp-2 text-[13px] text-[var(--fg-2)]">{mailSubject(personLine(m.text))}</p>
            <span data-mail-receipt={m.delivered ? 'delivered' : 'waiting'} className="font-mono text-[11px] text-[var(--fg-3)]">{m.delivered ? 'Delivered' : 'Waiting'}</span>
            {!m.delivered && m.reason ? <p data-mail-refusal={mailId} className="text-[12px] text-[var(--warning)]">{personLine(m.reason)}</p> : null}
        </div>
    );
}

/**
 * Older thread payloads can still contain a delivery row. The mail card replaces it on those clients too.
 */
export function ChatDeliveryRow(_props: { m: ChatThreadMessage; onOpenMail?: ((messageId: string) => void) | undefined }) {
    return null;
}

export interface ChatFlyoutProps {
    /** The chat's agent is mid-turn (Tynn #745): a message typed now waits out the undo window (core/send-grace.ts). */
    busy?: boolean | undefined;
    /** The chat's agent runs: a send its hold kept back can go now (Tynn #1159). */
    agentRunning?: boolean | undefined;
    /** Why the chat's agent was really refused a start (never a hold's words): a send its hold kept back says it. */
    startRefusal?: string | null | undefined;
    /** Pick the .exe for a provider hidden behind a batch wrapper (Tynn #577). */
    onChooseProviderProgram?: ((provider: string) => Promise<ProviderProgramChosen>) | undefined;
    thread: ChatThread | null;
    /** How many lines the chat shows now (core/chat-window.ts): the caller derives only those from the ledger. */
    onWindowLines?: ((lines: number) => void) | undefined;
    /** Ask again for the older messages that could not be read (Tynn #1252). */
    onRetryEarlier?: (() => void) | undefined;
    /** Why the conversation could not be read, or is not kept up any more, with its Retry (Tynn #1260). */
    readProblem?: AgentReadProblem | undefined;
    /**
     * The chat agent's REAL context usage and window (`core/composer.ts` `composerMeter`), for the composer's meter.
     * `null` or absent = not reported, and then there is no meter — never a made-up window.
     */
    contextUsage?: ComposerMeter | null | undefined;
    /**
     * The approval to answer HERE, when this is where the composer is.
     *
     * Passed in rather than read from the thread, because which surface owns an approval is a
     * decision (`approvalPlacement`) and not a property of the conversation.
     */
    approval?: Approval | null | undefined;
    /** A toast carries this approval (Tynn #730): it is answered THERE, and the chat shows a marker, not a second set of buttons. */
    approvalInToast?: boolean | undefined;
    /** Whether A and D answer the request here (the window listens for them); its letters are drawn only then. */
    approvalKeys?: boolean | undefined;
    /**
     * Open a file the chat names, in the agent's workspace (core/chat-file-links.ts). Absent = nowhere to open it (genie's
     * own chat), and file references stay plain text.
     */
    onOpenFile?: ((path: string, line: number | null) => void) | undefined;
    /**
     * Open an agent or a workspace a pill in the chat names (genie#1263: `[agent:…|…]`, `[workspace:…|…]`, `[go:…]`) — only
     * ever on the person's click (genie#1265). Absent = such pills are their words, not links.
     */
    onOpenAgent?: ((agentId: string) => void) | undefined;
    onOpenWorkspace?: ((workspaceId: string) => void) | undefined;
    /** The agents and workspaces a pill may name, by id or name. Keep it referentially stable: every reply re-renders on a new one. */
    refs?: { agents: ChatRefs['agents']; workspaces: ChatRefs['workspaces'] } | undefined;
    /** Open a piece of AgentInbox mail the chat shows, by its inbox id. Absent = nowhere to open it; the rows stay text. */
    onOpenMail?: ((messageId: string) => void) | undefined;
    /** What the chat agent's helpers are doing (Tynn #1426); absent or empty = nothing is drawn. Keep the list the session's own. */
    helpers?: readonly HelperView[] | undefined;
    /** Open one helper's report and steps in the Agent view. Absent = its line is words. */
    onOpenHelper?: ((agentId: string, helperId: string) => void) | undefined;
    /** The agent's own commands and skills (core/provider-commands.ts), offered in the composer's `/` menu. */
    commands?: readonly ProviderCommand[] | null | undefined;
    /** The option id in flight for THIS chat's parked approval (core/approval-answering.ts); `null` = none. */
    answeringApproval?: string | null | undefined;
    /** The host's refusal of the last answer to THIS approval, in words, for the card. */
    approvalRefusal?: string | null | undefined;
    /** `note`: the person's words with the answer (beta.33 item 16), delivered to the agent; absent = none. */
    onAnswerApproval?: ((optionId: string, note?: string) => void) | undefined;
    /** Trust the chat agent's workspace, from its approval card (Tynn #618). Absent = not offered. */
    onTrustWorkspace?: (() => Promise<unknown>) | undefined;
    /**
     * `agentId`: the chat the message was typed in (genie#1261) — each chat has its own composer, and reading the
     * attachments is async, so the chat on screen by the time it is sent may be another.
     */
    onSend: (text: string, attachments?: readonly Attachment[], agentId?: string, sendId?: string) => void | Promise<ChatSendOutcome>;
    /** What this window sent and the host's rows do not have yet (Tynn #1718). Its owner keeps it, so it outlives a chat that is closed or drawn elsewhere. */
    sends?: SendGrace | undefined;
    /** Absent = no close button (the doctor window: the chat is the page, not a panel). */
    onClose?: (() => void) | undefined;
    /**
     * An undelivered draft's action (§4.4), by its id: `Send now` while the agent runs, else the chat's ONE `Restart`
     * (genie#1238) — the agent is restarted and every undelivered message to it is sent, in order.
     */
    onRestartAndSend?: ((draftId: string) => void) | undefined;
    /** Put an undelivered draft away, unsent (the owner, 2026-10-20: it was "stuck on my screen"). */
    onDiscardDraft?: ((draftId: string) => unknown) | undefined;
    /**
     * Take back one of your messages still QUEUED for the turn's end (Tynn #843), by its prompt id: the host's
     * `resolvePrompt(…, 'withdraw' | 'edit')`. Absent: queued messages offer no Withdraw / Edit.
     */
    onResolveQueued?: QueuedResolve | undefined;
    /**
     * Present = a turn is running AND it can be stopped with the agent kept (`turnStopOffered`): `Stop this turn` sits on
     * the context line, with the turn's status. Absent = no turn Stop in the chat — never a Stop that ends the agent.
     */
    onStopTurn?: (() => unknown) | undefined;
    /** The host took that stop and the turn has not ended yet (`LiveSession.stopAsked`). */
    turnStopping?: boolean | undefined;
    /** Which turn runs (`turnNamed`): a stop is about that one. */
    turnName?: string | undefined;
    /**
     * `Interrupt and send` on a message waiting behind a step (beta.33 item 21): end the current turn so what waits runs
     * next. Absent = this turn cannot be stopped from here; the waiting message still says why.
     */
    onInterruptAndSend?: (() => unknown) | undefined;
    /** Read one image a sent message kept, from the host (Tynn #642): its pill's thumbnail on first hover. Absent: images are named only. */
    loadAttachment?: ((agentId: string, attachmentId: string) => Promise<AttachmentReply>) | undefined;
    /** Present = the agent's provider login is held for its rate limit: `Resume now` on the context line (Tynn #794). */
    onResumeLimit?: (() => unknown) | undefined;
    /** Signed out: `Log in` on the context line, with the provider's name. */
    onProviderLogin?: { provider: string; run: () => unknown } | undefined;
    /** Its API key was refused (Tynn #1452): `Replace key` on the context line, for its account. */
    onReplaceKey?: { readonly account: { readonly id: string; readonly label: string }; readonly run: (accountId: string) => void } | undefined;
    /** Claude Code did not start (Tynn #1218): the one button of its card. Absent = this window may not. */
    onFixStart?: ((agentId: string, fix: StartFix) => Promise<StartFixAnswer>) | undefined;
    /** The entries of the workspace's .codex/config.toml that are switched off now (Tynn #1246), their ids with a space between; the chat's line of one has Put it back. */
    entriesOff?: string | undefined;
    onPutBackEntry?: ((agentId: string, id: string) => Promise<CodexPutBack>) | undefined;
    /** Who can press it, said instead of a button the host would refuse (Tynn #1226; start-fix.ts). Words, not a function: this view redraws only for what it shows. */
    startInstead?: string | undefined;
    /** Its account paused by the provider: `Try again` on the context line, for every agent on that login. */
    onAccountRetry?: (() => unknown) | undefined;
    /** The programs the host is updating or installing now (Tynn #1285): the start's own button says so. */
    programsAtWork?: readonly string[] | undefined;
    /** Its chat is not being saved (Tynn #1251): said above the composer, with the button when this window may save it. */
    notSaved?: NotSaved | null | undefined;
    onSaveChat?: ((agentId: string) => Promise<SaveAnswer>) | undefined;
    /** Tynn #1089: `Switch to <account>` on the active-out line — the normal switch (`accounts.act` switch). */
    onSwitchAccount?: ((accountId: string, way?: SwitchWay) => unknown) | undefined;
    /** This agent follows to the account Genie went back to, now (Tynn #1428). */
    onSwitchNow?: (() => Promise<{ readonly ok: boolean; readonly reason?: string }>) | undefined;
    /** Tynn #1089: Send all, one message at a time with a result each (core/send-all.ts); `sending` is how far it is. */
    onSendAllKept?: ((items: readonly import('../../core/send-all.js').SendAllItem[]) => unknown) | undefined;
    sending?: import('../../core/send-all.js').SendAllState | null | undefined;
    /** Where the width is remembered; absent = the window's localStorage (tests pass their own). */
    widthStorage?: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
    /** The width the dock gives the chat (the content row reserves the same; Tynn #798). Absent = the remembered width. */
    dockWidth?: number | undefined;
    /** What the view beside it keeps when its edge is dragged (core/narrow-window.ts `chatKeep`). */
    dockKeep?: number | undefined;
    /**
     * WHERE IT IS (Tynn #1306): beside the page; `folded` in a narrow window, still mounted and not seen; or `over` the page. The
     * chat is the same one in all three, so its words, its caret and where it is scrolled to are too.
     */
    place?: 'docked' | 'folded' | 'over' | undefined;
    /** Takes the way to ask whether the person is in this chat: typing in it, or with something in it not sent yet. */
    onInUse?: ((read: () => boolean) => void) | undefined;
    /** The edge was dragged — the new width, live, so the reserve follows; the panel remembers it at the drag's end. */
    onDockWidth?: ((width: number) => void) | undefined;
    /**
     * The chat's agent against the workspace on screen (`core/chat-scope.ts`). `elsewhere`: the composer and the header
     * NAME the agent's workspace. `blocked`: the workspace on screen has no agent to message — the reason replaces the
     * composer. Absent = `here` (the doctor window, which has no workspace on screen).
     */
    scope?: ChatScope | undefined;
    /**
     * The kept drafts (genie#1261, core/chat-draft-keeper.ts): each chat's composer starts from its own and writes its
     * changes back, so a draft survives a restart and a reload. `'loading'` = not read yet: no composer is mounted until
     * it is. Absent = nothing kept (the doctor window, a remote host).
     */
    drafts?: ChatDraftKeeper | 'loading' | undefined;
    /**
     * WHAT THE OTHER PERSON IS TYPING (Tynn #730, core/typing-mirror.ts): this window's composer text goes out through
     * `onTyping`; another window's on this chat's agent comes in as `peerTyping`, shown over the composer, never in it.
     */
    onTyping?: ((agentId: string, text: string) => void) | undefined;
    peerTyping?: { label: string; text: string } | null | undefined;
    /**
     * A pill to put into a chat's draft (genie#1280: a plan step's chat icon, core/plan-pill.ts). Applied once that chat's
     * composer is mounted, then reported through `onInserted`. Focuses the composer only when the insert says so (the
     * person's click); nothing else here moves focus (genie#1235).
     */
    insert?: ChatInsert | null | undefined;
    onInserted?: ((seq: number) => void) | undefined;
}

const browserStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
    try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
};

/**
 * The composer's picks as bytes: react-fancy's `PromptAttachment` carries the `File` the person attached (5.10.0,
 * react-fancy#16). One restored from a kept draft before its File came back carries only its `ref` (genie#1261): its bytes
 * are read from Genie's draft store. One with neither cannot be sent, so it is named in the text that goes, rather than
 * vanishing.
 */
async function readAttachments(picked: readonly { name: string; file?: File; type?: string; ref?: string }[], readRef?: (ref: string | undefined) => Promise<Uint8Array | null>): Promise<Attachment[]> {
    return Promise.all(picked.map(async (a) => {
        const bytes = a.file ? new Uint8Array(await a.file.arrayBuffer()) : ((await readRef?.(a.ref)) ?? new Uint8Array(0));
        return { name: a.name, type: a.file?.type ?? a.type ?? '', bytes };
    }));
}

/** A chat's send error set (`error`) or cleared (`null`); the same object when nothing changes. */
/**
 * WHY A SEND WAS NOT SENT, SEEN (react-fancy 5.70.0): the composer kept the draft, and this line under it says why —
 * never a send that silently did nothing. react-fancy's own `role="alert"` is visually hidden and is the one announced,
 * so this line is not a second alert. Gone with the chat's next send. An agent HELD while its CLI is updated is no error
 * (Tynn #1159), but nothing sends the message later either: the line says it was not sent and must be sent again, and once
 * the agent runs (`started`) that it can go now, until the next send or until the draft is emptied. A hold that ended in a
 * real refusal (`startRefusal`) is red, with that reason.
 */
export function ComposerSendError({ chat, name = 'The agent', error: sendError, held = false, unknown = false, started = false, startRefusal = null, onChooseProviderProgram }: { chat: string; name?: string | undefined; error: string | null; held?: boolean | undefined; /** It may have arrived: its answer was lost (Tynn #1718). */ unknown?: boolean | undefined; started?: boolean | undefined; startRefusal?: string | null | undefined; onChooseProviderProgram?: ((provider: string) => Promise<ProviderProgramChosen>) | undefined }) {
    if (!sendError) return null;
    if (held && started) return <StartHeld words={`${name} has started. Your message was not sent; send it now.`} spin={false} className="px-1 pt-1.5" />;
    if (held && !startRefusal) return <StartHeld words={`Not sent. ${sendError} Send it again then.`} className="px-1 pt-1.5" />;
    const error = held && startRefusal ? startRefusal : sendError;
    // A first message starts the agent: its refused start is met here first (Tynn #577).
    const provider = onChooseProviderProgram ? providerOfProgramProblem(error) : null;
    return (
        <div data-chat-send-error={chat} className="flex items-center gap-1.5 px-1 pt-1.5 text-[12px] text-[var(--danger)]">
            <Icon name="circle-alert" size="xs" />
            <span>{unknown ? 'Genie cannot tell whether it arrived' : 'Not sent'}: {error}</span>
            {provider !== null ? <ProviderProgramChoice provider={provider} reason={error} onChoose={() => onChooseProviderProgram!(provider)} /> : null}
        </div>
    );
}

/** The stored files a sent message carried (genie#1261): released once the message holds their bytes. */
const sentRefs = (picked: readonly { ref?: string }[]): string[] => picked.flatMap((a) => (typeof a.ref === 'string' ? [a.ref] : []));

/** An unsent message's file, back for the composer that asks (Tynn #1029): taken once, as the File react-fancy keeps. */
function restoreHeld(held: Map<string, File>, entry: ChatDraftFile): File | undefined {
    const file = held.get(entry.id);
    if (!file) return undefined;
    held.delete(entry.id);
    return file;
}

const NO_MESSAGES: readonly ChatThreadMessage[] = [];

/** Drawn only when something it shows changed (renderer/stable-view.tsx, genie#1340): never for another agent's push. */
export const ChatFlyout = stableView(ChatFlyoutBody, 'ChatFlyout');

function ChatFlyoutBody({
    busy = false, agentRunning = false, startRefusal = null, onChooseProviderProgram,
    thread, onWindowLines, onRetryEarlier, readProblem, contextUsage = null, approval, approvalInToast = false, approvalKeys = true, commands, answeringApproval, approvalRefusal, onAnswerApproval, onTrustWorkspace,
    onSend, sends, onClose, onOpenFile, onOpenAgent, onOpenWorkspace, refs: refsIn, onOpenMail, onRestartAndSend, onDiscardDraft, onResolveQueued, onStopTurn, turnStopping, turnName, onInterruptAndSend, loadAttachment, onResumeLimit, onProviderLogin, onReplaceKey, programsAtWork, onFixStart, startInstead, entriesOff, onPutBackEntry, onAccountRetry, notSaved, onSaveChat, onSwitchAccount, onSwitchNow, onSendAllKept, sending, widthStorage, scope, dockWidth, onDockWidth, drafts, onTyping, peerTyping, insert, onInserted,
    dockKeep, place = 'docked', onInUse, helpers, onOpenHelper,
}: ChatFlyoutProps) {
    countRender('ChatFlyout');
    const keeper = drafts === 'loading' ? undefined : drafts;
    const storage = widthStorage === undefined ? browserStorage() : widthStorage;
    const [ownDockWidth, setOwnDockWidth] = useState(() => readChatDockWidth(storage));
    // Drawn at the width derived from the saved one and the window (Tynn #787); the Shell hands its own derived width down.
    const viewportWidth = useViewportWidth();
    const width = dockWidth ?? chatDockDrawnWidth(ownDockWidth, viewportWidth);
    // What a pill may open (core/chat-markup.ts): only the destinations this chat has an opener for.
    const canFile = Boolean(onOpenFile);
    const canAgent = Boolean(onOpenAgent);
    const canWorkspace = Boolean(onOpenWorkspace);
    const replyRefs = useMemo<ChatRefs>(() => ({
        files: canFile,
        agents: canAgent ? refsIn?.agents ?? [] : [],
        workspaces: canWorkspace ? refsIn?.workspaces ?? [] : [],
    }), [canFile, canAgent, canWorkspace, refsIn]);
    // A sent image's thumbnail, read for THIS thread's agent (Tynn #642): stable while the agent is, as the agent view's is.
    const attachmentRef = useRef(loadAttachment);
    attachmentRef.current = loadAttachment;
    const canLoadAttachment = loadAttachment !== undefined;
    const threadAgentId = thread?.agentId ?? null;
    const lettersAnswer = useAnswerKeys(approval ?? null);
    const threadAttachment = useMemo(
        () => (canLoadAttachment && threadAgentId !== null ? (attachmentId: string) => attachmentRef.current!(threadAgentId, attachmentId) : undefined),
        [canLoadAttachment, threadAgentId],
    );
    const setWidth =(w: number) => { setOwnDockWidth(w); onDockWidth?.(w); };

    /**
     * Drag the LEFT edge (the panel is anchored right). Pointer capture keeps the drag alive over whatever is underneath;
     * the width is clamped so the view keeps its room, handed up live so the reserve follows, and written once, when the
     * drag ends.
     */
    const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        const startX = e.clientX;
        const from = width;
        let last = from;
        const onMove = (ev: PointerEvent) => { const next = clampChatDockWidth(from + (startX - ev.clientX), window.innerWidth, dockKeep); if (next === last) return; last = next; setWidth(last); };
        const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            // A drag that never moved the edge (it was already at the window's limit) leaves the saved width alone (Tynn #787).
            if (last !== from) writeChatDockWidth(storage, last);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    };
    /** The same separator from the keyboard: arrows move the edge 16px, and the width is kept. */
    const keyResize = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        const step = e.key === 'ArrowLeft' ? 16 : e.key === 'ArrowRight' ? -16 : 0;
        if (step === 0) return;
        e.preventDefault();
        const next = clampChatDockWidth(width + step, window.innerWidth, dockKeep);
        // A press that cannot move the clamped edge is not a new width: the saved one stays (Tynn #787).
        if (next === width) return;
        setWidth(next);
        writeChatDockWidth(storage, next);
    };

    /**
     * Follow the end of the thread while the person is AT the end; once they scroll up to read,
     * new messages do not drag them back down. Opening a thread starts at its end.
     */
    const scrollRef = useRef<HTMLDivElement>(null);
    const { on: followRef, toEnd, scrolled } = useFollowEnd(scrollRef);
    /*
     * UNDO SEND (Tynn #745, core/send-grace.ts): a message typed to a busy agent waits out the window here, drawn at the end
     * of its thread with Undo and Send now; then it goes as any send does. Nothing typed is lost when the chat goes away.
     */
    const onSendRef = useRef(onSend);
    onSendRef.current = onSend;
    const keeperRef = useRef(keeper);
    keeperRef.current = keeper;
    /*
     * A HELD MESSAGE'S FILES (Tynn #1029): the Files picked with it, by attachment id, while it waits. An unsend puts its
     * draft back, and react-fancy asks `restoreAttachment` for each file the draft names: these answer first, so a file
     * comes back even where no draft store keeps it. Forgotten once the message has really gone.
     */
    const heldFiles = useRef(new Map<string, File>());
    // The message back in its chat's composer (core/send-grace.ts `putBackUndone`): its whole draft when the composer gave
    // one, else its words. Only the person's own Undo or Esc focuses it.
    const putBackInto = (chat: string, undone: string | ChatDraft, focus: boolean): void => {
        putBackUndone(composerRefs.current, chat, undone, focus,
            keeper && chat !== '' ? { initial: (c) => keeper.initial(c) ?? null, change: (c, d) => keeper.change(c, d) } : null);
    };
    const putBack = (h: HeldSend, focus: boolean): boolean => {
        // No box for its chat, and nothing that keeps a draft for it.
        if (!composerRefs.current.get(h.chat) && !(keeper && h.chat !== '')) return false;
        for (const a of h.attachments ?? []) if (a.file) heldFiles.current.set(a.id, a.file);
        putBackInto(h.chat, h.draft ?? h.text, focus);
        return true;
    };
    /*
     * ONE ROW, FROM THE PRESS TO THE END (Tynn #1718, core/sent-rows.ts): what goes from here is in the thread from the press on, and stays
     * until the host's row of it is in the thread. Refused, it stays with the reason, and is sent again from there.
     */
    const threadRef = useRef(thread);
    threadRef.current = thread;
    const [ownSends] = useState(() => new SendGrace(() => {}));
    const grace = sends ?? ownSends;
    const deliver = (h: HeldSend): Promise<ChatSendOutcome> => {
        const picked = h.attachments ?? [];
        const kept = keeperRef.current;
        if (threadRef.current?.agentId === h.chat) grace.note(h.id, seenNow(threadRef.current, h.text));
        return submitFromComposer({
            read: () => readAttachments(namePastedImages(h.text, picked), kept ? (ref) => kept.readRef(ref) : undefined),
            send: (files) => onSendRef.current(h.text, files, h.chat, h.id),
            release: () => { kept?.sent(h.chat, sentRefs(picked)); for (const a of picked) heldFiles.current.delete(a.id); },
        });
    };
    const [, setHeldSeq] = useState(0);
    useEffect(() => {
        const off = grace.subscribe(() => setHeldSeq((n) => n + 1));
        return () => { off(); grace.flush(); };
    }, [grace]);
    const mine = grace.held(thread?.agentId ?? '');
    // The host's rows of these are drawn now, so the copies are not: they are let go once that is on the screen.
    const arrived = thread ? [...sentRows(thread, mine).keys()].join(' ') : '';
    useEffect(() => { if (arrived !== '') grace.arrived(arrived.split(' ')); }, [arrived, grace]);
    // One sent from elsewhere (a saved prompt): what its chat shows, once it does.
    const unseen = thread?.loaded === true ? mine.filter((h) => h.seen === undefined) : [];
    useEffect(() => { if (thread) for (const h of unseen) grace.note(h.id, seenLate(thread, h)); });
    const startedSince = useStartedSince(mine, agentRunning);
    const sendActions: SendActions = {
        onUndo: (id) => { grace.undo(id, (h) => putBack(h, true)); },
        onSendNow: (id) => { grace.sendNow(id, deliver); },
        onRemove: (id) => { const h = grace.undo(id); if (h) keeper?.sent(h.chat, sentRefs(h.attachments ?? [])); },
    };
    // THE LIST ITSELF is what the scroll effect below goes by, not a key made of its end (Tynn #1718): with the chat full, mail that
    // comes in above the last message while the oldest goes leaves the number, the first and the last as they were. Every change is
    // another list, a reply that grows too (beta.33 item 6).
    const drawn = thread?.messages ? withSends<ChatThreadMessage>(thread, mine) : NO_MESSAGES;
    /**
     * FOLLOWING LIVE = THE LAST 500 LINES (the owner, 2026-10-22; core/chat-window.ts). Only the messages holding the
     * thread's last `lines` lines are drawn; the rest stays in memory. Earlier history pages in, another
     * CHAT_LIVE_LINES at a time, from the control at the top (or by scrolling to the top), keeping the reader's place;
     * back at the end, the window shrinks to the live 500 again.
     */
    const [lines, setLines] = useState(CHAT_LIVE_LINES);
    const messages = drawn;
    const windowStart = chatWindowStart(messages, lines);
    const shown = windowStart === 0 ? messages : messages.slice(windowStart);
    // ONE RESTART IN THE CHAT (genie#1238): on the latest message waiting for one — the restart sends every undelivered
    // message, in order, so a Restart on each was the same button many times over.
    // THE QUEUE (Tynn #702): your messages waiting behind the turn, and those not delivered, in the order written.
    const queue = (() => {
        const yours = messages.filter((m) => (m.who ?? (m.from === 'you' ? 'you' : 'agent')) === 'you');
        // A withdrawn message (Tynn #843) was taken back on purpose: not waiting, and not "not delivered".
        // Nor is one that may have been read (Tynn #1214): sent again only by its own button.
        const undelivered = yours.filter((m) => m.send === undefined && !m.delivered && !m.queued && !m.withdrawn && !m.unsure);
        return { waiting: yours.filter((m) => m.queued || (m.waiting !== undefined && m.delivered)).length, undelivered, sendable: undelivered.filter((m) => !m.reason) };
    })();
    // SEND ALL'S RESULTS SAY WHAT THE CHAT SAYS NOW (Tynn #1089): one handed over but waiting in the run (held on a limit)
    // reads Waiting; one delivered reads Sent. A failure stays as reported.
    const liveSending = sending ? { ...sending, results: sending.results.map((r) => {
        if (r.outcome === 'failed') return r;
        const m = messages.find((x) => x.id === r.id);
        if (!m) return r;
        return { id: r.id, text: r.text, outcome: m.delivered ? 'sent' as const : m.queued ? 'waiting' as const : r.outcome };
    }) } : sending;
    const restartOn = [...messages].reverse().find((m) => (m.who ?? (m.from === 'you' ? 'you' : 'agent')) === 'you' && m.send === undefined && !m.delivered && !m.queued && !m.withdrawn && !m.unsure && !m.reason && m.resend !== 'send')?.id ?? null;
    /**
     * THE READER'S PLACE (Tynn #1252): the first messages in view and how far below the scroller's top each is, kept from the
     * last scroll and the last draw. Older messages arrive when they arrive, above what is being read, so the place is a
     * message and not a height: new rows at the end at the same moment do not move it either. Two spares, for a message that
     * an older page changes (a thought joined to the one before it).
     */
    const placeRef = useRef<Place>([]);
    const keepPlace = (el: HTMLElement): void => { placeRef.current = followRef.current ? [] : messagesInView(el); };
    const showEarlier = () => {
        // The page asked for is still coming, or failed and waits for Try again: nothing wider to draw yet.
        if (windowStart === 0 && (thread?.earlierLoading === true || thread?.earlierProblem !== undefined)) return;
        followRef.current = false;
        if (scrollRef.current) keepPlace(scrollRef.current);
        setLines((n) => n + CHAT_LIVE_LINES);
    };
    /**
     * JUMP TO LATEST (the owner, 2026-11-04, Tynn #944): whether the thread is at its end, for the button that is there
     * whenever it is not. Set from the scroll position (`onScroll`), the same test that decides following; its press is
     * the way back to Following Live — the live 500 lines, the end of the thread, following on.
     */
    const [atEnd, setAtEnd] = useState(true);
    const openHelper = onOpenHelper && threadAgentId !== null ? (id: string) => onOpenHelper(threadAgentId, id) : undefined;
    const jumpToLatest = () => {
        placeRef.current = [];
        followRef.current = true;
        setAtEnd(true);
        // Paged into history: back to the live window; the layout effect puts the end in view once it is drawn.
        if (lines > CHAT_LIVE_LINES) setLines(CHAT_LIVE_LINES);
        toEnd();
    };
    useLayoutEffect(() => { followRef.current = true; setAtEnd(true); setLines(CHAT_LIVE_LINES); }, [thread?.agentId]);
    useEffect(() => { onWindowLines?.(lines); }, [lines, onWindowLines]);
    /** History behind what is drawn: messages held but not drawn, or ledger rows not derived yet. */
    const behind = windowStart > 0 || thread?.earlier === true;
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        if (followRef.current) { toEnd(); return; }
        const moved = movedBy(el, placeRef.current);
        // Written only when it moved: Chromium's own scroll anchoring may have done it, and a write would end that.
        if (Math.abs(moved) >= 1) el.scrollTop += moved;
        keepPlace(el);
        // What came may lie below what is read, with no scroll event for it: the way down is there then too.
        if (!atThreadEnd(el.scrollTop, el.scrollHeight, el.clientHeight)) setAtEnd(false);
    }, [drawn, lines, thread?.agentId, thread?.earlierLoading, thread?.earlierProblem, thread?.beginning]);
    /** Their message, when what came after it has pushed it out of view, or it is below what is read (Tynn #1718). */
    const { place: sentPlace, look: lookForSent, show: showSent } = useSentPlace(scrollRef, shown, busy || Boolean(approval), thread?.answered);
    /**
     * An OBSERVED agent gets a different SHAPE of chat, not a disabled one.
     *
     * It is a TUI the user opened via Take Over. Genie can put a message in its AgentInbox and
     * cannot see what it says back, so the composer says `send to <name>'s inbox` and the head
     * chip reads `observed · mail only`. **Replies are not shown, because that TUI does not
     * report them** — an empty transcript there would read as an agent ignoring you.
     */
    const mailOnly = thread?.fidelity === 'observed';
    /**
     * WHO you are writing to, with WHERE when it is not the workspace on screen (the owner, beta.26: a message meant for
     * prism went to moic). `Message lark — in beta.example` can not be read as the project you are looking at.
     */
    const elsewhere = scope?.kind === 'elsewhere' ? scope.workspace : null;
    const elsewhereId = scope?.kind === 'elsewhere' ? scope.workspaceId : null;
    const contextWords = thread?.context?.retryAt !== undefined ? <RetryCountdown at={thread.context.retryAt} /> : <ChatPlanLine text={thread?.context?.text ?? 'Working'} plan={thread?.context?.planView} />;
    /** Said in the status line, once (Tynn #1643): a line of its own is for what asks something, or says that the agent waits for room. */
    /** Its helpers or its commands hold the move (Tynn #1542). */
    const held = thread?.account?.holds !== undefined && thread.account.stays === undefined && thread.account.restarting !== true;
    const moves = thread?.activeOut?.moveNow ? thread.activeOut.words : held ? `${accountLine(thread!.account!).words}.` : null, switchNow = moves !== null && onSwitchNow ? { words: moves, run: onSwitchNow } : null;
    const asks = thread?.activeOut && (thread.activeOut.switchTo || !(thread.activeOut.moveNow || thread.activeOut.calm)) ? thread.activeOut : null;
    /** One line, its words cut short where they do not fit (all of them are in the tooltips), unless it says what went wrong. */
    const oneLine = thread?.account !== undefined && thread.account.stays === undefined && (thread.account.movesTo !== undefined || thread.account.restarting === true || ['ok', 'cool'].includes(thread.context?.tone ?? 'ok'));
    const blocked = scope?.kind === 'blocked' ? scope.reason : null;
    const sendKey = useSendKey();
    // Resolved after mount, as the title bar's hint is: reading `navigator` while rendering is a hydration mismatch.
    const [keysPlatform, setKeysPlatform] = useState('generic');
    useEffect(() => { setKeysPlatform(detectPlatform(browserPlatformHints()) === 'apple' ? 'darwin' : 'generic'); }, []);
    const addressee = thread ? (elsewhere ? `${thread.name} — in ${elsewhere}` : thread.name) : null;
    // The agent's workspace COLOUR (genie#1300): beside its name in the header, and down the composer's edge.
    const color = useAgentColor(thread?.agentId);
    /**
     * ONE DRAFT PER CHAT (genie#1261, core/chat-drafts.ts): every chat typed in keeps its own composer, so a half-typed
     * message stays with the chat it was typed in. Updated during render — the documented "adjust state while rendering"
     * pattern — so the chat's own composer is there on the first frame it is shown; `keepChat` returns the same list
     * once it is in, so this settles in one pass.
     */
    const activeChat = blocked ? null : thread?.agentId ?? '';
    const [chats, setChats] = useState<readonly string[]>(() => keepChat([], activeChat));
    const keptChats = keepChat(chats, activeChat);
    if (keptChats !== chats) setChats(keptChats);
    /**
     * EACH CHAT'S COMPOSER, BY ITS AGENT (genie#1280): react-fancy 5.65's `PromptInputHandle`, so a pill can be put into
     * one chat's draft. An insert waits until its chat's composer is mounted; it is applied once (`applied`), and kept
     * through the keeper because `setDraft` does not fire `onDraftChange`.
     */
    const composerRefs = useRef(new Map<string, DraftHandle>());
    /*
     * WITHDRAW / EDIT A QUEUED MESSAGE (Tynn #843, core/queued-withdraw.ts): the host takes it out of the queue, or says it
     * was delivered first; only then do its words come back to this chat's composer. One press at a time per message.
     */
    /** The one message sent again by its own button (Tynn #1214). */
    const [again, setAgain] = useState<string | null>(null);
    const [queuedBusy, setQueuedBusy] = useState<ReadonlySet<string>>(() => new Set());
    const [queuedProblems, setQueuedProblems] = useState<Readonly<Record<string, string>>>({});
    const onQueuedAction = onResolveQueued ? (messageId: string, pressed: QueuedAction): void => {
        const m = messages.find((x) => x.id === messageId);
        const chat = activeChat;
        if (!m?.promptId || chat === null || queuedBusy.has(messageId)) return;
        setQueuedBusy((b) => new Set(b).add(messageId));
        setQueuedProblems((p) => { if (!(messageId in p)) return p; const next = { ...p }; delete next[messageId]; return next; });
        void takeBackQueued({
            pressed, promptId: m.promptId, text: m.text,
            composer: () => composerRefs.current.get(chat)?.getDraft() ?? (keeper && chat !== '' ? keeper.initial(chat) ?? null : null),
            resolve: onResolveQueued,
            putBack: (text, focus) => putBackInto(chat, text, focus),
        }).then((r) => {
            setQueuedBusy((b) => { const next = new Set(b); next.delete(messageId); return next; });
            if (!r.ok) setQueuedProblems((p) => ({ ...p, [messageId]: r.reason }));
        });
    } : undefined;
    const aside = useRef<HTMLElement | null>(null);
    const inUse = useRef<() => boolean>(() => false);
    inUse.current = () => {
        const at = document.activeElement;
        if (at !== null && aside.current?.contains(at) === true && isTypingTarget(at as never)) return true;
        const draft = activeChat === null ? undefined : composerRefs.current.get(activeChat)?.getDraft();
        return draft !== undefined && (draft.text.trim() !== '' || draft.pills.length > 0 || draft.attachments.length > 0);
    };
    useEffect(() => { onInUse?.(() => inUse.current()); }, [onInUse]);
    const applied = useRef<number | null>(null);
    useEffect(() => {
        if (!insert || drafts === 'loading' || applied.current === insert.seq) return;
        const keep = keeper && insert.agentId !== '' ? (agentId: string, draft: ChatDraft) => keeper.change(agentId, draft) : undefined;
        if (!applyChatInsert(composerRefs.current, insert, keep)) return;
        applied.current = insert.seq;
        onInserted?.(insert.seq);
    }, [insert, drafts, keeper, keptChats, onInserted]);

    return (
        <aside
            ref={aside}
            data-chat="pinned"
            data-chat-place={place}
            // Whether the subject's own conversation is loaded — the smoke reads it on a page reached without `chat=`.
            data-chat-loaded={thread?.loaded ? 'true' : 'false'}
            // Whose chat this is — the smoke reads it after a Dashboard row click (genie#1209).
            data-chat-subject={thread?.agentId ?? ''}
            // Whether its agent is mid-turn, so a message sent now waits out the undo window (the Esc-unsend proof reads it).
            data-chat-busy={busy ? 'true' : 'false'}
            // ESC UNSENDS (Tynn #1029, core/send-grace.ts): the newest message of this chat still in its window comes back
            // into the composer and never goes. Bubbled, so a menu inside that took Esc keeps it; with nothing waiting it
            // is left alone, and Esc keeps its meaning (the Agent view's blur / Inspector / Dashboard).
            onKeyDown={(e) => { unsendOnEscape(e, grace, activeChat, (h) => putBack(h, true)); }}
            style={{ width }}
            // A layer of its own, over the page and a hosted site (10) and under the open inbox (20): its edge to drag lay over the inbox and took presses there (Tynn #1646).
            // Folded it is not seen but keeps its size, so nothing in it is laid out or scrolled anew when it opens.
            className={`${place === 'docked' ? 'relative z-15' : place === 'over' ? 'absolute inset-y-0 right-0 z-40 shadow-2xl' : 'invisible absolute inset-y-0 right-0'} flex min-h-0 min-w-0 shrink-0 flex-col border-l border-[var(--border-1)] bg-[var(--surface)]`}
        >
            {/* The left edge (Tynn #798): drag it, or arrow it, to size the dock — remembered. */}
            <div
                data-chat-resize=""
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize chat"
                aria-valuenow={width}
                tabIndex={0}
                onPointerDown={startResize}
                onKeyDown={keyResize}
                className="absolute inset-y-0 left-0 z-30 w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-[var(--accent)]/40 focus-visible:bg-[var(--accent)]/40 focus-visible:outline-none"
            />
            <div data-chat-header="" className="flex h-9 shrink-0 items-center gap-2 border-b border-[var(--border-1)] px-3">
                <WorkspaceSwatch color={color} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                    {thread ? thread.name : 'genie'}
                </span>

                {/*
                  * THE AGENT IS FROM ANOTHER WORKSPACE (Tynn #1002): said in its own words, never in a hover. It read "in Tynn"
                  * with its meaning only in a tooltip, and "in Tynn" reads as the Tynn product. A click opens that workspace.
                  */}
                {elsewhere ? (
                    onOpenWorkspace && elsewhereId ? (
                        <Button size="xs" labelClassName="contents" type="button" data-chat-scope="elsewhere" data-chat-scope-workspace={elsewhereId} onClick={() => onOpenWorkspace(elsewhereId)} className="shrink-0 rounded-sm bg-[var(--warning)]/15 px-1.5 py-px text-[11px] text-[var(--warning-text)] hover:bg-[var(--warning)]/25 dark:bg-[var(--warning)]/15 dark:text-[var(--warning-text)] dark:hover:bg-[var(--warning)]/25">Agent from {elsewhere}</Button>
                    ) : (
                        <span data-chat-scope="elsewhere" className="shrink-0 rounded-sm bg-[var(--warning)]/15 px-1.5 py-px text-[11px] text-[var(--warning-text)]">Agent from {elsewhere}</span>
                    )
                ) : null}

                {mailOnly ? (
                    <span data-chat-chip="mail-only" className="rounded-sm bg-[var(--bg-2)] px-1.5 py-px font-mono text-[10px] text-[var(--fg-3)]">
                        observed · mail only
                    </span>
                ) : null}

                {/* The unread count, or nothing. `0` would claim you are up to date, which is a
                    different statement from "we could not read the count". */}
                {thread?.unread !== null && thread?.unread !== undefined && thread.unread > 0 ? (
                    <span data-chat-unread={thread.unread} className="rounded-sm bg-[var(--warning)]/15 px-1.5 font-mono text-[11px] text-[var(--warning)]">
                        {thread.unread}
                    </span>
                ) : null}

                {onClose ? (
                    <Button size="xs" labelClassName="contents"
                        type="button"
                        aria-label="Close chat"
                        title="Close chat"
                        onClick={onClose}
                        className="flex size-5 shrink-0 items-center justify-center rounded text-[var(--fg-4)] hover:bg-[var(--bg-2)]"
                    >
                        <Icon name="x" size="xs" />
                    </Button>
                ) : null}
            </div>

            {/* THE CONTEXT LINE: what the agent is doing, in the board's words. Absent until read — never "Idle" as a guess.
                While a turn runs that can be stopped, `Stop this turn` sits at its end: with the turn, not under Send. */}
            {thread?.context || thread?.account || switchNow || onStopTurn || onResumeLimit || onProviderLogin || onReplaceKey || onAccountRetry ? (
                <div data-chat-context={thread?.context?.tone ?? 'ok'} {...(thread?.context?.title ? { title: thread.context.title } : {})} className={`flex min-h-9 shrink-0 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1.5 text-[12px] ${CONTEXT_TONE[thread?.context?.tone ?? 'ok']}`}>
                    {thread?.account ? (
                        // Both on one line of text (Tynn #1379): the account stands on the first line of a long one, not halfway down it.
                        <span className={`flex min-w-0 items-baseline gap-2 ${oneLine ? 'whitespace-nowrap' : ''}`.trim()}>
                            {oneLine ? <span data-chat-doing="" {...(thread.context?.planView || thread.context?.title ? {} : { title: thread.context?.text })} className="min-w-14 shrink-[4] truncate">{contextWords}</span> : contextWords}
                            {/* THE ACCOUNT IT IS REALLY ON (Tynn #1084), and each step of a move to another (Tynn #1248). Beside words that may take a second line its
                                name gives way first, whole in the tooltip: a long one left them a column one word wide (Tynn #1643). */}
                            <span data-chat-account="" {...(oneLine || thread.account.stays ? {} : { style: { minWidth: `min(${accountLine(thread.account).words.length + 2}ch, 6rem)` } })} className={`${oneLine ? 'min-w-0 truncate' : thread.account.stays ? 'min-w-24' : 'shrink-[9999] truncate'} ${accountLine(thread.account).warn || thread.account.stays ? 'text-[var(--warning-text)]' : 'text-[var(--fg-3)]'}`}
                                title={thread.account.stays ? `It stays on ${thread.account.label}: ${thread.account.stays}` : `${moves ? `${moves} ` : ''}${accountLine(thread.account).title}`}>
                                {thread.account.stays ? `· stays on ${thread.account.label}: ${thread.account.stays}` : `· ${accountLine(thread.account).words.replace(/^./, (c) => c.toLowerCase())}`}
                            </span>
                        </span>
                    ) : contextWords}
                    {switchNow ? <span {...(held ? { 'data-chat-account-holds': '' } : {})} className="ml-auto flex shrink-0 items-center"><ChatSwitchNow of={thread?.agentId ?? ''} held={held} words={switchNow.words} chatWidth={width} run={switchNow.run} /></span> : null}
                    {onStopTurn ? <TurnStop of={thread?.agentId ?? ''} turn={turnName} onStop={onStopTurn} stopping={turnStopping} agentName={thread?.name} className={switchNow ? '' : 'ml-auto'} /> : switchNow ? <TurnStopPlace /> : null}
                    {onProviderLogin ? (
                        <HostButton action="agent.sign-in" of={thread?.agentId ?? ''} size="xs" labelClassName="contents"
                            type="button"
                            data-action="provider-login"
                            title={`Open the ${providerName(onProviderLogin.provider)} login in a window of its own`}
                            run={() => onProviderLogin.run()}
                            className={`ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--warning)] bg-[var(--warning)]/10 px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--warning)]/20 ${WARNING_IN_DARK}`}
                        >
                            <ProviderLogo provider={onProviderLogin.provider} size="xs" className="text-[var(--fg-1)]" />
                            Log in
                        </HostButton>
                    ) : null}
                    {onReplaceKey ? <span className="ml-auto flex shrink-0"><ReplaceKeyButton account={onReplaceKey.account} onReplaceKey={onReplaceKey.run} /></span> : null}
                    {onAccountRetry ? (
                        <HostButton action="agent.account-retry" of={thread?.agentId ?? ''} size="xs"
                            type="button"
                            data-action="account-retry"
                            title="Once the account is put right with the provider: every agent it stopped comes back"
                            run={onAccountRetry}
                            className={`ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--danger)] bg-[var(--danger)]/10 px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--danger)]/20 ${DANGER_IN_DARK}`}
                        >
                            Try again
                        </HostButton>
                    ) : null}
                    {onResumeLimit ? (
                        <HostButton action="agent.resume-limit" of={thread?.agentId ?? ''} size="xs"
                            type="button"
                            data-action="resume-limit"
                            title="Resume now — every agent waiting for this provider's rate limit goes on"
                            run={onResumeLimit}
                            className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-1)] px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--bg-2)]"
                        >
                            Resume now
                        </HostButton>
                    ) : null}
                </div>
            ) : null}
            {thread && asks ? (
                // THE ACTIVE ACCOUNT RAN OUT (Tynn #1089): a row of its own under the context line, the words whole (squeezed into
                // that line it read "Spent is out…"), and under Ask me the one click to switch. The button is short, as in the title bar: the words beside it name
                // the account, and a long name on the button left them no room (Tynn #1643).
                <div data-chat-active-out="row" role="status" className={`flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] px-4 py-1.5 text-[12px] ${asks.back && !asks.failed ? 'bg-[var(--bg-2)] text-[var(--fg-2)]' : 'bg-[var(--warning)]/10 text-[var(--warning)]'}`}>
                    <span className="min-w-0 flex-1">{asks.words}</span>
                    {asks.switchTo && onSwitchAccount ? (
                        <HostButton action="accounts.switch" of={asks.switchTo.id} size="xs"
                            type="button"
                            data-action="switch-account"
                            aria-label={asks.back ? 'Switch back' : `Switch to ${asks.switchTo.label}`}
                            title={`Make ${asks.switchTo.label} the active account: every agent continues on it, on its own conversation`}
                            run={() => onSwitchAccount(asks.switchTo!.id, ...(asks.back ? ['back' as const] : []))}
                            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs text-[var(--fg-1)] ${asks.back && !asks.failed ? 'border-[var(--border-1)] hover:bg-[var(--bg-2)]' : `border-[var(--warning)] bg-[var(--warning)]/10 hover:bg-[var(--warning)]/20 ${WARNING_IN_DARK}`}`}
                        >
                            {asks.back ? 'Switch back' : 'Switch'}
                        </HostButton>
                    ) : null}
                </div>
            ) : null}

            {/*
             * THE SCROLLER and THE COLUMN are two elements (the owner could not scroll at all): one element that
             * both scrolled and packed its messages to the bottom (`justify-end`) overflowed at its TOP, and
             * overflow at the start of a scroll container cannot be scrolled to — a long thread lost its top and
             * had no scrollbar. The column is at least as tall as the scroller, so a short thread still sits at the
             * bottom, and a long one grows downward, where scrolling reaches it.
             *
             * Both sit in a positioned frame that also holds the Jump to latest layer, so the button floats over the
             * thread and never moves the layout.
             */}
            <div data-chat-frame="" className="relative flex min-h-0 flex-1 flex-col">
            <div
                ref={scrollRef}
                data-chat-scroll=""
                onScroll={(e) => {
                    const el = e.currentTarget;
                    setAtEnd(scrolled(el));
                    keepPlace(el);
                    lookForSent();
                    // Back at the end: Following Live again, so only the live 500 lines stay in the DOM.
                    if (followRef.current && lines > CHAT_LIVE_LINES) setLines(CHAT_LIVE_LINES);
                    // The person went to the top, with history behind: the next page comes in. A chat that is short for a moment stands at its
                    // top and at its end at once, and nobody went anywhere (Tynn #1718).
                    else if (!followRef.current && el.scrollTop === 0 && behind) showEarlier();
                }}
                // `relative` (genie#1290): the scroller is the containing block of the replies' absolutely positioned "Copied" live
                // regions (react-fancy's and ChatProse's sr-only spans). Unpositioned, they escaped it and stretched the document.
                className="relative min-h-0 flex-1 overflow-y-auto"
            >
            <div
                data-chat-log=""
                // `[overflow-wrap:anywhere]`, inherited by every row (Tynn #944): a long unbroken word, path or URL breaks
                // inside the column's width rather than widening it, and — unlike `break-word` — it lowers the rows'
                // min-content width, so a flex row can shrink to the column. Code blocks still scroll in their own box
                // (react-fancy's `[&_pre]:overflow-x-auto`); `pre` does not wrap. Never an `overflow-x-hidden` here: that
                // would cut words off unseen.
                className="flex min-h-full min-w-0 flex-col justify-end gap-3 px-3 py-3 [overflow-wrap:anywhere]"
                // A file link (`#file:…`) opens the file in the agent's workspace, its tree revealed — never navigates the window.
                // An agent or workspace pill (genie#1263) opens it. Only on this click: the person's own (genie#1265).
                onClick={canFile || canAgent || canWorkspace ? (e) => {
                    const a = (e.target as HTMLElement).closest?.('a');
                    const target = a ? chatLinkTarget(a.getAttribute('href') ?? '') : null;
                    if (!target) return;
                    e.preventDefault();
                    if (target.kind === 'file') onOpenFile?.(target.path, target.line);
                    else if (target.kind === 'agent') onOpenAgent?.(target.id);
                    else onOpenWorkspace?.(target.id);
                } : undefined}
            >
                {/*
                 * An empty thread says NOTHING. No fake greeting, no system line, no "how can I
                 * help" — every one of those is a message the agent did not send, attributed to
                 * it, in the one place a person reads what it said.
                 *
                 * Three speakers, three shapes (the board): YOU on the right in a bubble; the agent
                 * BY NAME in violet; a peer as `wren → atlas`. Rendering `role` alone once labelled a
                 * sibling agent's message `user` — the same word as the owner's.
                 */}
                {/* THE OBSERVED FACT CARD (the board): what this chat IS for a Take Over window, said once at the top — not an
                    empty transcript, which would read as an agent ignoring you. */}
                {mailOnly && thread ? (
                    <div data-chat-fact="observed" className="mx-3 mb-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2 text-[12px] leading-normal text-[var(--fg-3)]">
                        {thread.name} runs in a terminal. What you send here lands in its inbox, which it reads when its TUI asks, and mail it sends you shows here. Its replies in the terminal are not shown — that TUI does not report them.
                    </div>
                ) : null}
                {/* genie's empty thread (the board): what genie is for — the one thread with no work of its own to show. */}
                {thread?.agentId === 'genie' && messages.length === 0 && thread.loaded !== false ? (
                    <div data-chat-empty="genie" className="my-auto flex flex-col items-start gap-1.5 px-1">
                        <div className="text-[14px] font-semibold">No messages with genie yet.</div>
                        <div className="text-[13px] leading-normal text-[var(--fg-3)]">genie can reach any agent in any workspace. Name one with @, or pick a thread above.</div>
                    </div>
                ) : null}
                {/* EARLIER HISTORY (core/chat-window.ts): how many messages are behind the window, and the page that brings them in. */}
                <ChatEarlier thread={thread} undrawn={windowStart} behind={behind} onShow={showEarlier} onRetry={onRetryEarlier} />
                <ChatMessages
                    messages={shown}
                    thread={thread}
                    refs={replyRefs}
                    mailOnly={mailOnly}
                    onOpenMail={onOpenMail}
                    onDiscardDraft={onDiscardDraft}
                    onSendAgain={onSendAllKept ? (m) => { setAgain(m.id); onSendAllKept([{ id: m.id, text: m.text }]); } : undefined}
                    sendingKept={sending?.running === true}
                    sendingAgain={sending?.running === true ? again : null}
                    onQueuedAction={onQueuedAction}
                    queuedBusy={queuedBusy}
                    queuedProblems={queuedProblems}
                    entriesOff={entriesOff}
                    onPutBackEntry={onPutBackEntry}
                    onOpenHelper={openHelper}
                    loadAttachment={threadAttachment}
                    readProblem={readProblem}
                    sendActions={sendActions}
                    startedSince={startedSince}
                    startRefusal={startRefusal}
                    onChooseProviderProgram={onChooseProviderProgram}
                />
                {/* ONE QUEUE, ONE ACTION (Tynn #702): what waits and what was not delivered, counted, with one Send all now. */}
                <ChatQueueBar
                    agentId={thread?.agentId}
                    turn={turnName}
                    stopping={turnStopping}
                    agentName={thread?.name ?? 'the agent'}
                    waiting={queue.waiting}
                    undelivered={queue.undelivered.length}
                    onInterruptAndSend={onInterruptAndSend}
                    sending={liveSending}
                    onSendAll={queue.sendable.length > 0 && (onSendAllKept || onRestartAndSend) ? () => {
                        // Tynn #1089: each in the order written, with progress and a result each, at the bar.
                        if (onSendAllKept) { setAgain(null); onSendAllKept(queue.sendable.map((m) => ({ id: m.id, text: m.text }))); return; }
                        // While it runs, each in the order written; not running, the chat's one Restart, which sends them all.
                        if (queue.sendable.some((m) => m.resend === 'send')) for (const m of queue.sendable) onRestartAndSend!(m.id);
                        else onRestartAndSend!(restartOn ?? queue.sendable.at(-1)!.id);
                    } : undefined}
                    onDiscardAll={queue.undelivered.length > 0 && onDiscardDraft ? () => Promise.all(queue.undelivered.map((m) => onDiscardDraft(m.id))).then(() => undefined) : undefined}
                />
                {(thread?.messages?.length ?? 0) > 0 ? <ChatActivityLine activity={thread?.activity} /> : null}
                {/* The board's error rule: a broken session ends the transcript with the failure, in red. */}
                {thread?.context?.start ? (
                    <div data-chat-error="" className="border-y border-[var(--danger)] py-2">
                        <StartFailureCard key={thread.agentId} agentId={thread.agentId} programsAtWork={programsAtWork} failure={thread.context.start} onFix={onFixStart ? (fix) => onFixStart(thread.agentId, fix) : undefined} instead={startInstead} />
                    </div>
                ) : thread?.context?.tone === 'bad' ? (
                    <div data-chat-error="" className="flex items-start gap-2 border-y border-[var(--danger)] py-1.5 font-mono text-[11px] text-[var(--danger)]">
                        <FailureLine context={thread.context} />
                    </div>
                ) : null}
            </div>
            </div>
            {/*
             * JUMP TO LATEST: there whenever the thread is not at its end. A layer over the bottom of the thread, so it
             * adds no height and moves nothing; the layer lets the wheel and clicks through, the button takes its own.
             * It never takes focus (genie#1235: nothing here moves it): a press is cancelled before the browser focuses
             * it, and it is not a tab stop, so the caret stays in the composer. From the keyboard, End scrolls the thread.
             */}
            {sentPlace?.where === 'above' ? (
                <div data-sent-place-layer="" className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center">
                    <SentPlaceLine place={sentPlace} onShow={() => { followRef.current = false; showSent(); if (scrollRef.current) keepPlace(scrollRef.current); }} />
                </div>
            ) : null}
            {atEnd ? null : (
                <div data-chat-jump-layer="" className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center">
                    <Button
                        type="button"
                        size="xs"
                        icon="arrow-down-to-line"
                        data-chat-jump=""
                        tabIndex={-1}
                        title="Jump to the newest message and follow live"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={jumpToLatest}
                        className="pointer-events-auto rounded-full border border-[var(--border-2)] bg-[var(--surface)] px-3 py-1 text-[11px] text-[var(--fg-2)] shadow-md hover:bg-[var(--bg-2)]"
                    >
                        {sentPlace?.where === 'below' ? 'Your message is below' : 'Jump to latest'}
                    </Button>
                </div>
            )}
            </div>

            {/* What its helpers are doing (Tynn #1426), always in view; a chat read at its end stays there as the panel grows. */}
            {thread ? (
                <ChatHelpers agentId={thread.agentId} helpers={helpers} onOpen={openHelper} onDrawn={() => { if (followRef.current) toEnd(); }} />
            ) : null}

            {thread && notSaved ? (
                <div className="shrink-0 border-t border-[var(--danger)] px-3 py-2">
                    <ChatNotSaved key={thread.agentId} agentId={thread.agentId} state={notSaved} onSave={onSaveChat ? () => onSaveChat(thread.agentId) : undefined} />
                </div>
            ) : null}

            {/*
             * Directly above the composer, because that is where the person already is. The
             * approval renders wherever the composer is — one actionable rendering, and a
             * marker everywhere else.
             */}
            {approval && approvalInToast ? (
                <div data-chat-approval="" tabIndex={-1} className="shrink-0 border-t border-[var(--border-1)] focus:outline-none">
                    <ApprovalMarker where="the toast at the bottom left" item={`approval:${thread?.agentId ?? ''}`} />
                </div>
            ) : approval ? (
                <div data-chat-approval="" tabIndex={-1} className="shrink-0 border-t border-[var(--border-1)] focus:outline-none">
                    <ApprovalCard
                        key={approval.request}
                        approval={approval}
                        answering={answeringApproval ?? null}
                        refusal={approvalRefusal ?? null}
                        onAnswer={(id, note) => onAnswerApproval?.(id, note)}
                        growsUp
                        keys={approvalKeys}
                        agentName={thread?.name}
                        onTrustWorkspace={onTrustWorkspace}
                    />
                </div>
            ) : null}

            <div
                {...(color ? { 'data-composer-edge': color } : {})}
                style={wsStyle(color)}
                className={`relative shrink-0 border-t border-[var(--border-1)] p-2${color ? ' border-l-4 border-l-[var(--ws)]' : ''}`}
            >
                {/*
                 * WHAT THE OTHER PERSON IS TYPING (Tynn #730): floating just above the composer, so it takes no space and
                 * nothing moves when it comes and goes; never in the box, so nobody's own words or caret are touched.
                 */}
                {peerTyping ? (
                    <div data-peer-typing="" role="status" aria-live="polite" className="pointer-events-none absolute inset-x-2 bottom-full mb-1 flex items-center gap-1.5 rounded-md border border-[var(--border-1)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--fg-2)] shadow-sm">
                        <Icon name="monitor" size="xs" className="shrink-0 text-[var(--fg-3)]" />
                        <span className="shrink-0 font-medium">{peerTyping.label} is typing</span>
                        <span className="min-w-0 truncate text-[var(--fg-3)]">{typingTail(peerTyping.text)}</span>
                    </div>
                ) : null}
                {/*
                 * `PromptInput` — *"the chat composer every AI app rebuilds"*: auto-growing,
                 * slash commands, @-mentions, drop-to-attach, keyboard submit, live token
                 * budget. Hand-rolling a textarea here would be rebuilding it badly.
                 *
                 * `⌘↵` sends and a bare Enter is a newline, which is the component's own
                 * behaviour and the design's requirement.
                 *
                 * 5.39.0 (react-fancy#32, asked for by this composer): a quiet footer — the paperclip and the send arrow
                 * as icons, the shortcut in the send button's tooltip instead of an inline hint — and the meter only near
                 * the limit, on the agent's REAL context (`contextUsage`), or not at all when that was never reported.
                 * A paste of PASTE_PILL_CHARS+ characters is a pill where it was pasted, expanded in place when sent; a pasted
                 * image is a pill too, and reaches `onSubmit` as a file — sent as an image block, its marker kept in
                 * the text and the file named after it (`core/composer.ts`).
                 */}
                {/* No agent on screen to message: the reason, and nothing to type into — a message here would go to a
                    project the person is not looking at (the owner, beta.26). */}
                {blocked ? (
                    <div data-chat-blocked="" role="status" className="flex items-center gap-2 rounded-lg border border-[var(--border-1)] px-3 py-2 text-[12px] text-[var(--fg-2)]">
                        <Icon name="circle-alert" size="xs" />
                        <span>{blocked}</span>
                    </div>
                ) : null}
                {/*
                 * One composer per chat (genie#1261): the chat on screen shows its own; the others stay mounted, hidden, so
                 * their drafts — text, paste pills, attachments — are there when their chat comes back. A blocked chat
                 * hides them all and drops none. While the kept drafts are still loading none is mounted: one mounted now would
                 * start empty, and react-fancy reads `defaultDraft` only at mount.
                 */}
                {drafts !== 'loading' ? (
                // The file limit's toast (ComposerFileLimit): fixed at the window's corner, so nothing here moves.
                <Toast.Provider position="bottom-end" maxToasts={2}>
                <ChatComposers chats={keptChats} active={activeChat}>
                    {(chat) => (
                    // A file over MESSAGE_FILE_LIMIT is refused as it is added, counted against the draft as it is now.
                    <ComposerFileLimit count={() => draftFileCount(composerRefs.current.get(chat)?.getDraft())}>
                    <PromptInput
                        ref={(handle: DraftHandle | null) => { if (handle) composerRefs.current.set(chat, handle); else composerRefs.current.delete(chat); }}
                        {...(contextUsage
                            ? { budgetTokens: contextUsage.size, usedTokens: contextUsage.used, meter: 'near-limit' as const }
                            // The type requires a budget; with the meter hidden it is never drawn, and nothing is made up.
                            : { budgetTokens: 0, meter: 'hidden' as const })}
                        attachButton="icon"
                        sendButton="icon"
                        /*
                         * THE PERSON'S SEND KEY (Tynn #637, react-fancy 6.21+): exactly this combination sends, its new line is
                         * the other, and the send button's tooltip and name say it. THE KEYS LINE IN THE BOX (Tynn #641; the
                         * owner: "this line should be in the box, not under it. it should be to the left of the send button"):
                         * Genie's whole line, both keys, in the slot left of Send, which truncates before it moves Send. The
                         * kit's own hint names only the send key, so it is off: the keys are said once.
                         */
                        submitKey={toHotkey(sendKey, keysPlatform)}
                        platform={fancyPlatform(keysPlatform)}
                        showHint={false}
                        beforeSend={blocked ? null : <span data-composer-keys="" className="block truncate text-[10px] text-[var(--fg-4)]">{sendKeyHint(sendKey, keysPlatform)}</span>}
                        pasteThreshold={PASTE_PILL_CHARS}
                        pasteImages
                        previewChars={30}
                        commands={toPromptCmds(commands)}
                        placeholder={!thread ? 'Message this agent' : mailOnly ? `send to ${thread.name}'s inbox${elsewhere ? ` — in ${elsewhere}` : ''}` : approval && approvalKeys && lettersAnswer ? `Reply to ${addressee}, or answer with A / D` : `Message ${addressee}`}
                        /*
                         * Its kept draft (genie#1261, core/chat-draft-keeper.ts): it starts from it — `defaultDraft`, read at
                         * mount, which never moves focus or a caret (genie#1235) — reports each change under its own chat, and
                         * keeps attachments in Genie's store. A chat with no agent ('') keeps nothing.
                         */
                        {...(keeper && chat !== '' ? {
                            ...(keeper.initial(chat) ? { defaultDraft: keeper.initial(chat)! } : {}),
                            persistAttachment: (file: File) => keeper.persistFile(file),
                        } : {})}
                        /* A file of an unsent message first (Tynn #1029), then the draft store’s. */
                        restoreAttachment={(entry: ChatDraftFile) => restoreHeld(heldFiles.current, entry) ?? (keeper && chat !== '' ? keeper.restoreFile(entry) : undefined)}
                        /* Each change: to the kept draft, and to the other people on this agent (Tynn #730). A window that keeps no
                           drafts (a window driving another machine) still reports what is typed. Only the chat on screen is
                           typed in: a hidden composer, holding its kept draft, never reports it as typing. */
                        {...((keeper || onTyping) && chat !== '' ? { onDraftChange: draftChange(keeper, chat, chat === activeChat ? onTyping : undefined) } : {})}
                        /*
                         * IN ONE PLACE (Tynn #1718): the message is in the thread from the press on, so the composer is empty at once,
                         * and what became of it is said there. To a busy agent it waits out the undo window first, files and all
                         * (Tynn #745, #1029). Its draft as sent is what comes back to be edited; its Files wait for that. Its stored
                         * files are released only once it is sent.
                         */
                        onSubmit={(text, picked: readonly HeldFile[]) => {
                            for (const a of picked) if (a.file) heldFiles.current.set(a.id, a.file);
                            const more = { draft: composerRefs.current.get(chat)?.getDraft() ?? null, attachments: picked, seen: seenNow(thread, text), deliver };
                            if (holdsSend({ busy, files: picked.length }) && (text.trim() !== '' || picked.length > 0)) grace.hold(chat, text, more);
                            else grace.send(chat, text, more);
                            // It is drawn at the end of the thread: a reader following there sees it.
                            if (followRef.current) setTimeout(toEnd, 0);
                            return Promise.resolve(undefined);
                        }}
                    />
                    </ComposerFileLimit>
                    )}
                </ChatComposers>
                </Toast.Provider>
                ) : null}
            </div>
        </aside>
    );
}

/** Beside a message that was missing here and was put back from the provider's own copy of the chat (Tynn #1251). */
function PutBack({ from }: { from: string | undefined }) {
    if (from === undefined) return null;
    return <> · <span data-chat-put-back="" title={`This chat was not being saved when this was said. Genie put it back from ${from}’s own copy.`}>put back from {from}</span></>;
}

/** Takes one message of yours that was not sent, or may not have been read, out of the chat. */
const RemoveMessage = ({ id, onRemove }: { id: string; onRemove: (id: string) => unknown }) => (
    <HostButton action="queue.discard" of={id} size="xs" variant="ghost" type="button" icon="x" data-action="remove-draft" data-draft={id} aria-label="Remove this message" title="Remove this message" run={() => onRemove(id)} className="h-auto px-1 py-0 text-[13px] leading-none text-[var(--fg-3)] hover:text-[var(--fg-1)]" />
);

export interface ChatMessagesProps {
    /** Tynn #1260: in place of the loading bars, why there is no conversation to show; under one that is, why it stands still. */
    readonly readProblem?: AgentReadProblem | undefined;
    readonly messages: readonly ChatThreadMessage[];
    readonly thread: ChatThread | null;
    readonly refs: ChatRefs;
    /** An observed agent (a Take Over window): your mail shows whether it was read. */
    readonly mailOnly: boolean;
    readonly onOpenMail?: ((messageId: string) => void) | undefined;
    readonly onDiscardDraft?: ((draftId: string) => unknown) | undefined;
    /** Send again, on your message that may not have been read (Tynn #1214). Absent: not offered. */
    readonly onSendAgain?: ((message: ChatThreadMessage) => void) | undefined;
    /** Kept messages are being sent now, and which of them by its own button. */
    readonly sendingKept?: boolean | undefined;
    readonly sendingAgain?: string | null | undefined;
    /** Withdraw / Edit on your queued (or withdrawn) message (Tynn #843), by the message's id. Absent: not offered. */
    readonly onQueuedAction?: ((messageId: string, pressed: QueuedAction) => void) | undefined;
    /** Messages whose Withdraw / Edit is with the host now: their buttons are disabled until it answers. */
    readonly queuedBusy?: ReadonlySet<string> | undefined;
    /** What the host said when a Withdraw / Edit lost (it was delivered first), by message id. */
    readonly queuedProblems?: Readonly<Record<string, string>> | undefined;
    /** As the chat's own (ChatFlyoutProps). */
    readonly entriesOff?: string | undefined;
    readonly onPutBackEntry?: ((agentId: string, id: string) => Promise<CodexPutBack>) | undefined;
    /** Open the report of a helper that finished or failed (Tynn #1426). Absent = its row is words. */
    readonly onOpenHelper?: ((helperId: string) => void) | undefined;
    /** Read one image a sent message kept, for THIS thread's agent (Tynn #642): the pill's thumbnail. Absent: images are named only. */
    readonly loadAttachment?: ((attachmentId: string) => Promise<AttachmentReply>) | undefined;
    /** What may be done with a message of this window's that the host's rows do not have yet (Tynn #1718). */
    readonly sendActions?: SendActions | undefined;
    /** The agent one was kept back by has started since (`useStartedSince`), or why it could not. */
    readonly startedSince?: boolean | undefined;
    readonly startRefusal?: string | null | undefined;
    readonly onChooseProviderProgram?: ((provider: string) => Promise<ProviderProgramChosen>) | undefined;
    /** Buttons for a thumb. */
    readonly touch?: boolean | undefined;
    /** The time, for a drawing without a clock (tests). */
    readonly now?: number | undefined;
}

export interface ChatEarlierProps {
    readonly thread: Pick<ChatThread, 'loaded' | 'earlierProblem' | 'earlierTooOld' | 'earlierLoading' | 'beginning'> | null;
    /** Messages held but not drawn (the desktop's window); 0 = everything held is drawn. */
    readonly undrawn: number;
    /** More messages come before those drawn. */
    readonly behind: boolean;
    readonly onShow: () => void;
    readonly onRetry?: (() => void) | undefined;
    /** Its buttons are for a thumb. */
    readonly touch?: boolean | undefined;
}

/** ABOVE THE FIRST MESSAGE, on the desktop and the phone: show more, loading, why it did not come, or the beginning. */
export function ChatEarlier({ thread, undrawn, behind, onShow, onRetry, touch = false }: ChatEarlierProps) {
    const size = touch ? 'min-h-11 text-[13px]' : 'text-[11px]';
    if (undrawn === 0 && thread?.earlierProblem !== undefined) return thread.earlierTooOld ? (
        <div data-chat-earlier="too-old" role="status" className={`flex items-center gap-2 self-center font-mono text-[var(--fg-3)] ${size}`}>
            <Icon name="circle-alert" size="xs" />
            <span>{thread.earlierProblem}</span>
        </div>
    ) : (
        <div data-chat-earlier="problem" role="alert" className={`flex items-center gap-2 self-center font-mono text-[var(--danger)] ${size}`}>
            <Icon name="circle-alert" size="xs" />
            <span data-chat-earlier-reason="" className="min-w-0">Earlier messages could not be loaded: {thread.earlierProblem}</span>
            {/* One line, always: the chat breaks long words anywhere and its rows inherit that, so a button that may shrink breaks inside a word. The reason wraps. */}
            {onRetry ? <Button size="xs" type="button" data-chat-earlier-retry="" onClick={onRetry} className={`shrink-0 whitespace-nowrap ${touch ? 'min-h-11 min-w-11' : ''}`}>Try again</Button> : null}
        </div>
    );
    if (thread?.loaded === false) return null;
    if (undrawn === 0 && thread?.earlierLoading === true) return (
        <div data-chat-earlier="loading" role="status" className={`flex items-center gap-1.5 self-center rounded-full border border-[var(--border-1)] px-3 py-0.5 font-mono text-[var(--fg-3)] ${size}`}>
            <Icon name="loader" size="xs" className="animate-spin" />
            Loading earlier messages
        </div>
    );
    if (undrawn === 0 && thread?.beginning === true) return <div data-chat-beginning="" className="self-center px-3 py-0.5 font-mono text-[11px] text-[var(--fg-4)]">Start of the conversation</div>;
    if (!behind) return null;
    return (
        <Button size="xs" type="button" data-chat-earlier={undrawn > 0 ? undrawn : 'more'} onClick={onShow} className={`self-center rounded-full border border-[var(--border-1)] px-3 py-0.5 font-mono text-[var(--fg-3)] hover:bg-[var(--bg-1)] ${size}`}>
            {undrawn > 0 ? `${undrawn.toLocaleString('en-US')} earlier ${undrawn === 1 ? 'message' : 'messages'} · show more` : 'Earlier messages · show more'}
        </Button>
    );
}

/**
 * THE CHAT'S ROWS, one per message — the desktop chat's, and the phone's (Tynn #652: "full chat stream" on the phone, the
 * same rows as here, never a phone summary). The scroller, the history window, the queue bar and the composer are the
 * surface's own.
 */
export function ChatMessages({ readProblem, messages, thread, refs: replyRefs, mailOnly, onOpenMail, onDiscardDraft, onSendAgain, sendingKept = false, sendingAgain = null, onQueuedAction, queuedBusy, queuedProblems, loadAttachment, entriesOff, onPutBackEntry, onOpenHelper, sendActions, startedSince = false, startRefusal = null, onChooseProviderProgram, touch, now }: ChatMessagesProps) {
    return (
        <>
            {/*
             * THE CONVERSATION IS STILL COMING (Tynn #659): an agent never viewed, while its host reads or sends the ledger.
             * A loading state, never its mail cards alone. An observed (mail-only) chat has no ledger to wait for.
             */}
            {thread && thread.loaded === false && !mailOnly && readProblem ? <AgentReadState name={thread.name} problem={readProblem} what="chat" />
            : thread?.loaded === false && !mailOnly ? (
                <div data-chat-loading="" role="status" aria-busy="true" aria-label={`Loading ${thread.name}’s conversation`} className="flex flex-col gap-2 py-1">
                    <div className="h-4 w-3/5 animate-pulse rounded-md bg-[var(--bg-2)]" />
                    <div className="ml-auto h-4 w-2/5 animate-pulse rounded-md bg-[var(--bg-2)]" />
                    <div className="h-4 w-4/5 animate-pulse rounded-md bg-[var(--bg-2)]" />
                </div>
            ) : null}
            {messages.map((m) => {
                const who = m.who ?? (m.from === 'you' ? 'you' : 'agent');
                const stamp = m.at !== null && m.at !== undefined ? <span data-chat-time={m.at} className="font-mono">{clock(m.at)}</span> : null;
                // The agent's mail with another agent (the board): one mono line, the arrows icon — no bubble, no speaker.
                // A STOPPED TURN (the composer's `Stop this turn`): one plain line where the reply ends.
                if (who === 'stopped') {
                    return (
                        <div key={m.id} data-chat-message={m.id} data-who="stopped" className="flex items-center gap-2 font-mono text-[11px] text-[var(--fg-3)]">
                            <Icon name="square" size="xs" />
                            <span>{personLine(m.text)}</span>
                            {stamp ? <span className="text-[var(--fg-4)]">· {stamp}</span> : null}
                        </div>
                    );
                }
                // THE AGENT'S THINKING (the owner, 2026-10-20): in its place among the replies, closed until you open it.
                if (who === 'thinking') {
                    return (
                        <details key={m.id} data-chat-message={m.id} data-who="thinking" className="max-w-[94%] text-[12px] text-[var(--fg-3)]">
                            <summary className="group flex cursor-pointer select-none items-center gap-1.5 font-mono text-[11px] hover:text-[var(--fg-2)]">
                                <Icon name="sparkles" size="xs" />
                                {/* Underlined on hover so it reads as something to open (the owner, 2026-10-23: "I did not realize I could click the thinking row to expand it"). */}
                                <span className="group-hover:underline">{m.from}’s thinking</span>
                                {stamp ? <span className="text-[var(--fg-4)]">· {stamp}</span> : null}
                            </summary>
                            <div className="mt-1 border-l-2 border-[var(--border-1)] pl-2.5">
                                <ChatReply text={m.text} refs={replyRefs} streaming={m.id === thread?.arriving} />
                            </div>
                        </details>
                    );
                }
                if (who === 'mail') return <ChatMailRow key={m.id} m={m} agentId={thread?.agentId} onOpenMail={onOpenMail} />;
                if (who === 'delivery') return <ChatDeliveryRow key={m.id} m={m} onOpenMail={onOpenMail} />;
                if (who === 'system' && m.helper !== undefined) return <ChatHelperEnd key={m.id} id={m.id} end={m.helper} stamp={stamp} onOpen={onOpenHelper} />;
                if (who === 'system' && m.carried !== undefined) return <ChatCarriedRow key={m.id} m={m} />;
                if (who === 'system' && m.switchedOff !== undefined && onPutBackEntry && thread && entriesOff?.split(' ').includes(m.switchedOff)) {
                    return (
                        <div key={m.id} data-chat-message={m.id} data-who="system" data-chat-switched-off="" className="flex max-w-[94%] flex-col items-start gap-1.5 font-mono text-[11px] text-[var(--fg-3)]">
                            <span className="[overflow-wrap:anywhere]">{personLine(m.text)}</span>
                            <PutBackEntry id={m.switchedOff} onPutBack={(id) => onPutBackEntry(thread.agentId, id)} />
                        </div>
                    );
                }
                if (who === 'system') {
                    return (
                        <div key={m.id} data-chat-message={m.id} data-who="system" className="flex items-center gap-2 font-mono text-[11px] text-[var(--fg-3)]">
                            {m.runsSince !== undefined ? <ChatRunning words={m.text} since={m.runsSince} /> : <>
                                <span className="text-[var(--violet-400)]"><Icon name="arrow-right-left" size="xs" /></span>
                                <span>{personLine(m.text)}</span>
                            </>}
                        </div>
                    );
                }
                return who === 'you' ? (
                    // One key from the press on: the host's row takes the place of this window's copy, on the same element (Tynn #1718).
                    <div key={m.sendId ?? m.id} data-chat-message={m.id} data-who="you" {...(m.send ? { 'data-chat-held': m.id } : {})} className={PERSON_MESSAGE}>
                        <div className="flex max-w-full items-center gap-2 font-mono text-[11px] text-[var(--fg-3)]"><span className="min-w-0">you{stamp ? <> · {stamp}</> : null}<PutBack from={m.putBackFrom} /></span>{thread && m.delivered ? <PinMessage id={m.id} agentId={thread.agentId} who="you" at={m.at} text={m.text} /> : null}</div>
                        {/* As you typed it (the owner, 2026-10-21): your newlines kept, a long word, URL or token broken ANYWHERE so the bubble
                            stays in its column (Tynn #784, renderer/prose-contain.ts PERSON_TEXT). */}
                        <div data-chat-user-text="" className={`${PERSON_TEXT} rounded-[10px] border px-2.5 py-2 text-[13px] leading-normal ${m.send && m.send.stage !== 'refused' ? `border-[var(--border-2)] bg-[var(--bg-2)] ${m.send.stage === undefined && !m.send.sending ? 'border-dashed opacity-80' : ''}` : m.delivered || m.queued ? 'border-[var(--border-1)] bg-[var(--bg-2)]' : m.withdrawn ? 'border-dashed border-[var(--border-2)] bg-[var(--bg-2)] text-[var(--fg-3)]' : 'border-dashed border-[var(--danger)] bg-[var(--bg-2)]'}`}>{m.text}</div>
                        {/* What it sent (Tynn #642): a kept image is the composer's own pill, its thumbnail read from the host on first hover. */}
                        {m.attachments ? <SentAttachments id={m.id} names={m.attachments} refs={m.attachmentRefs} load={loadAttachment} /> : null}
                        {/*
                         * An undelivered message is KEPT and MARKED, with the route to send it:
                         * the agent is not running. Dropping it loses what someone wrote, and
                         * showing it as sent is worse — they would wait for an answer that
                         * cannot come.
                         */}
                        {/* Your mail to a Take Over window: whether it has read it — the inbox's own receipt. */}
                        {m.waiting && m.delivered ? <ChatWaitingLive id={m.id} agentName={thread?.name ?? 'the agent'} waiting={m.waiting} /> : null}
                        {mailOnly && m.read !== undefined ? (
                            <span data-chat-read={m.id} className="font-mono text-[11px] text-[var(--fg-4)]">{m.read === null ? 'not read yet' : `read ${clock(m.read)}`}</span>
                        ) : null}
                        {/* Its next start gives it to the agent by itself (Tynn #1541): nothing to send, only to take out. */}
                        {m.keptForStart ? <span data-chat-kept={m.id} className="flex items-center justify-end gap-1.5 text-[12px] text-[var(--fg-3)]"><span>{`Kept. ${thread?.name ?? 'The agent'} gets it when you start it.`}</span>{onDiscardDraft ? <RemoveMessage id={m.id} onRemove={onDiscardDraft} /> : null}{m.draftProblem ? <span role="alert" className="text-[var(--danger)]">{m.draftProblem}</span> : null}</span> : null}
                        {m.queued && !m.keptForStart ? (m.switchNamed || m.movingTo || m.queuedForReturn || m.queuedForStart || m.queuedForReading || m.queuedForUpdate || m.queuedForBackground || m.queuedForProvider
                            ? <span data-chat-queued={m.id} className="flex items-center justify-end gap-1.5 font-mono text-[11px] text-[var(--fg-3)]"><span>{m.switchNamed ? 'Waiting' : m.movingTo ? `Waiting · moving to ${m.movingTo}` : m.queuedForReturn ? `Waiting · sent when ${thread?.name ?? 'the agent'} is back` : m.queuedForUpdate ? 'Waiting · sent when Genie is back' : m.queuedForStart ? `Starting ${thread?.name ?? 'the agent'} · sent when it is up` : m.queuedForBackground ? 'Waiting · its background work is started again first, then this is sent' : m.queuedForReading ? 'Sent · waits a moment for Genie to finish reading the account’s usage' : 'Queued · waiting for the provider to resume'}</span>{onQueuedAction && m.promptId ? <ChatQueuedActions id={m.id} busy={queuedBusy?.has(m.id) === true} onAction={onQueuedAction} /> : null}</span>
                            : <ChatQueuedNoteLive id={m.id} agentName={thread?.name ?? 'the agent'} silentSince={m.silentSince ?? null} actions={onQueuedAction && m.promptId ? <ChatQueuedActions id={m.id} busy={queuedBusy?.has(m.id) === true} onAction={onQueuedAction} /> : null} />) : null}
                        {/* A Withdraw / Edit that lost to the turn's end (Tynn #843): the host's words, on the message. */}
                        {queuedProblems?.[m.id] ? <span role="alert" className="text-[12px] text-[var(--warning)]">{queuedProblems[m.id]}</span> : null}
                        {/* WITHDRAWN (Tynn #843): taken back before the agent got it; kept, to edit back into the composer or remove. */}
                        {m.withdrawn ? (
                            <span data-chat-withdrawn={m.id} className="flex items-center justify-end gap-1.5 font-mono text-[11px] text-[var(--fg-3)]">
                                <span>Withdrawn · {thread?.name ?? 'the agent'} never got it</span>
                                {onQueuedAction && m.promptId ? <ChatQueuedActions id={m.id} busy={queuedBusy?.has(m.id) === true} withdrawn onAction={onQueuedAction} /> : null}
                                {onDiscardDraft ? <RemoveMessage id={m.id} onRemove={onDiscardDraft} /> : null}
                            </span>
                        ) : null}
                        {/* Given to a run that ended (Tynn #1214): it may have been read, so only the person sends it again. */}
                        {m.unsure ? (
                            <div data-chat-unsure={m.id} className="flex flex-wrap items-center justify-end gap-1.5 text-[12px] text-[var(--fg-3)]">
                                <span>Genie cannot tell whether {thread?.name ?? 'the agent'} read this.</span>
                                {onSendAgain && m.promptId ? <Button size="xs" type="button" data-action="send-again" data-message={m.id} loading={sendingAgain === m.id} disabled={sendingKept} onClick={() => onSendAgain(m)}>Send again</Button> : null}
                                {onDiscardDraft ? <RemoveMessage id={m.id} onRemove={onDiscardDraft} /> : null}
                                {m.draftProblem ? <span role="alert" className="text-[var(--danger)]">{m.draftProblem}</span> : null}
                            </div>
                        ) : null}
                        {m.send && sendActions ? (
                            <ChatSendLine send={m.send} now={now} touch={touch} {...sendActions}
                                refused={<ComposerSendError chat={thread?.agentId ?? ''} name={thread?.name} error={m.send.reason || 'Genie did not say why.'} held={m.send.startHeld === true} unknown={m.send.unknown === true} started={startedSince} startRefusal={startRefusal} onChooseProviderProgram={onChooseProviderProgram} />} />
                        ) : null}
                        {m.send || m.delivered || m.queued || m.withdrawn || m.unsure ? null : (
                            <div data-chat-undelivered={m.id} className="flex flex-col items-end gap-1.5">
                                {/* What is true NOW: an agent running again was not running when it was written — it is not "not running". */}
                                <span className="text-[12px] text-[var(--danger)]">Not delivered. {m.reason ?? (m.promptId ? 'Kept for you to send again.' : m.resend === 'send' ? `${thread?.name ?? 'the agent'} was not running when you sent it.` : `${thread?.name ?? 'the agent'} is not running.`)}</span>
                                {m.draftProblem && m.draftHeld ? (m.resend === 'send' ? null : <StartHeld words={m.draftProblem} />) : m.draftProblem ? <span role="alert" className="text-[12px] text-[var(--danger)]">{m.draftProblem}</span> : null}
                                {/* One message sent by mistake comes out here; sending is the queue bar's one action (Tynn #702). */}
                                {onDiscardDraft ? <RemoveMessage id={m.id} onRemove={onDiscardDraft} /> : null}
                            </div>
                        )}
                    </div>
                ) : (
                    <div key={m.id} data-chat-message={m.id} data-who={who} className="flex min-w-0 max-w-[94%] flex-col gap-1">
                        <div className="flex max-w-full items-center gap-2 font-mono text-[11px] text-[var(--fg-3)]"><span className="min-w-0"><span className="text-[var(--violet-400)]">{m.from}</span>{stamp ? <> · {stamp}</> : null}<PutBack from={m.putBackFrom} /></span>{thread && m.id !== thread.arriving ? <PinMessage id={m.id} agentId={thread.agentId} who={who === 'peer' ? 'peer' : 'agent'} at={m.at} text={m.text} from={m.from} /> : null}</div>
                        {/* An agent's or a peer's reply, RENDERED (the owner): Markdown through Fancy's ContentRenderer, sanitised by default. */}
                        <ChatReply text={m.text} refs={replyRefs} streaming={m.id === thread?.arriving} />
                    </div>
                );
            })}
            {thread && thread.loaded !== false && readProblem ? <AgentReadLine name={thread.name} problem={readProblem} /> : null}
        </>
    );
}

/**
 * The kept composers (genie#1261), one per chat in ONE list keyed by the chat's agent: a chat never changes slot, so a
 * switch only flips `hidden` and moves Genie's handle, and React keeps every instance — the way Genie 1 kept each
 * terminal panel mounted-hidden by its id (v0.7.0-beta.342 `renderer/lib/terminal-grid-layout.ts`).
 *
 * `data-chat-composer` — Genie's own handle on the composer, and only on the one on screen (never on the blocked
 * notice, never on a hidden draft). The smoke and the focus shortcut find the composer by it — with paste pills on,
 * react-fancy's input is a `contenteditable` `role="textbox"`, not a `<textarea>`, so a selector for the library's
 * element broke the day it changed. `data-chat-draft` names whose draft each one holds.
 */
export function ChatComposers({ chats, active, children }: { chats: readonly string[]; active: string | null; children: (chat: string) => ReactNode }) {
    return (
        <>
            {chats.map((chat) => (
                <div key={chat} data-chat-draft={chat} hidden={chat !== active} {...(chat === active ? { 'data-chat-composer': '' } : {})}>
                    <KeptDraft chat={chat} shown={chat === active} draw={children} />
                </div>
            ))}
        </>
    );
}

/**
 * A KEPT DRAFT IS NOT DRAWN AGAIN WHILE IT IS HIDDEN (genie#1273). The flyout re-renders on every event of the agent on
 * screen and hands down a new `draw` each time — the composer props of the chat on screen. Drawn straight into the list,
 * every kept PromptInput re-rendered on every event, so the renderer's per-event cost grew with the number of chats
 * opened. A hidden draft needs nothing from those props (it is not on screen; its own text lives in its own state), so it
 * is skipped until it is shown again — and then drawn with the props of that moment.
 */
const KeptDraft = memo(
    function KeptDraft({ chat, draw }: { chat: string; shown: boolean; draw: (chat: string) => ReactNode }) {
        return <>{draw(chat)}</>;
    },
    (prev, next) => prev.chat === next.chat && !next.shown,
);

/**
 * WHAT A PROVIDER SWITCH CARRIED INTO A TURN (Tynn story #380): "Context carried from <provider> (N turns)", closed until
 * opened, then the exact text the provider was given above the person's words. Never drawn as the person's message. What Genie
 * asked of the agent, and the answer to it, is drawn the same way (Tynn #1119).
 */
export function ChatCarriedRow({ m }: { m: ChatThreadMessage }) {
    return (
        <details data-chat-message={m.id} data-who="system" data-chat-carried="" className="max-w-[94%] text-[12px] text-[var(--fg-3)]">
            <summary className="group flex cursor-pointer select-none items-center gap-1.5 font-mono text-[11px] hover:text-[var(--fg-2)]">
                <Icon name="arrow-right-left" size="xs" />
                <span className="group-hover:underline">{personLine(m.text)}</span>
            </summary>
            <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap border-l-2 border-[var(--border-1)] pl-2.5 font-mono text-[11px] [overflow-wrap:anywhere]">{m.carried}</pre>
        </details>
    );
}

/** `Provider busy, retrying in N s` (Tynn #1060), counted down each second until the retry goes. */
function RetryCountdown({ at }: { at: number }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [at]);
    return <span data-chat-retry={at} className="truncate">{overloadRetryWords(at, now)}</span>;
}
