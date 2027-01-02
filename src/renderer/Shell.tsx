import type { FilesWaiting } from '../core/unsaved-files.js';
import { AgentReadLine, AgentReadState, type AgentReadProblem } from './components/AgentReadState.js';
import { readOnlyTerminals } from './read-only-terminals.js';
import type { QuestionImageDraft } from '../core/question-images.js';
import { isHere } from '../core/toolchain.js';
import { chatSubjectInScope, routeInScope, workspaceHome, WORKSTATION_SCOPE, type WindowScope } from '../core/workspace-window.js';
import { HibernatedWorkspace } from './components/HibernatedWorkspace.js';
import { HostButton, useHostSays } from './components/HostButton.js';
import type { Theirs } from './working.js';
import type { AttachmentReply } from '../core/thread-store.js';
import { useActivityFeeds } from './use-activity-feeds.js';
import { ApprovalsBehindContext, type ApprovalsBehind } from './approval-behind.js';
import { OnPageContext, useDrawnOnPage } from './on-page.js';
import type { TynnTabHost } from '../core/tynn-pages.js';
import type { TynnUpdateControls } from '../core/tynn-update-notice.js';
import type { TynnIssuesHost } from '../core/tynn-issues.js';
import { rateLimitAlert, type Headroom } from '../core/headroom.js';
import { headerLimits, type AccountsSnapshot } from '../core/accounts-view.js';
import type { OnKeepKey } from './components/AccountKey.js';
import type { AccountsAction, AccountsActResult, SwitchWay } from '../core/account-settings.js';
import { deviceExpiryAlert } from '../core/device-expiry.js';
import { PairPrompt } from './components/PairPrompt.js';
import type { PairRequest } from '../core/pair-confirm.js';
import { WaitsNotice } from './components/WaitsNotice.js';
import type { MailSignal } from '../core/mail-signals.js';
import { chatDockDrawnWidth, readChatDockWidth } from '../core/chat-width.js';
import { CHAT_FOLDED, chatKeep, RAIL_FOLDED, RAIL_WIDTH } from '../core/narrow-window.js';
import { useNarrowParts } from './use-narrow-parts.js';
import { useViewportWidth } from './use-viewport-width.js';
import { formatLanes, parseLanes } from '../core/lanes.js';
import { formatRoute, parseRoute, routeWorkspace } from '../core/route.js';
import { helperRoute } from '../core/helper-steps.js';
import { WorkspaceColorsContext, workspaceColorMap } from './workspace-colors.js';
import { folderName } from '../core/workspace-name.js';
import { Button, Icon, useEscapeKey } from '@particle-academy/react-fancy';
import type { TakeOverAsk } from './use-take-overs.js';
import { TakeOverNotice } from './components/TakeOverNotice.js';
import { type DockPanel, type DockNotice, type PinnedPanel } from '../core/dock.js';
import { chatScope, followChat } from '../core/chat-scope.js';
import { composerMeter } from '../core/composer.js';
import { updateChip } from '../core/update-chip.js';
import { useControlsInset, useOverlayColors } from './window-chrome.js';
import { ApprovalToastStack, cardWords, useApprovalToasts } from './components/ApprovalToasts.js';
import { keepOnly, type KeptWords } from './kept-words.js';
import { AlertToasts, type AlertToast } from './components/AlertToasts.js';
import { PageFootContext } from './components/PageRefusal.js';
import { ToastColumn } from './components/ToastColumn.js';
import { useOpenCard, useToastRoom } from './toast-fold.js';
import { NoticeToastStack, useNoticeToasts } from './components/NoticeToasts.js';
import type { OutsideExchange } from '../core/outside-comms.js';
import { type SignalAction, earlierRuns, needsYouCount, noticeClass, type DeckItem } from '../core/deck.js';
import { dismissedByTime, isNoticeToast } from '../core/genie-notices.js';
import { refusedOn, type RefusedAnswer } from '../core/sent-answers.js';
import { isApprovalToast } from '../core/approval-toasts.js';
import type { LiveSession } from '../core/roster.js';
import { turnNamed, turnStopOffered } from '../core/agent-view.js';
import { railSurfacesFor, railWorkspaces, type Surface } from '../core/rail-view.js';
import { AgentView, type AgentOpsProps } from './components/AgentView.js';
import type { ProviderProgramChosen } from './components/ProviderProgramChoice.js';
import { ChatFlyout, type ChatThread } from './components/ChatFlyout.js';
import { ChatStrip } from './components/ChatStrip.js';
import { useNow } from './use-now.js';
import { Dashboard } from './components/Dashboard.js';
import { DeckRow } from './components/DeckRow.js';
import { Onboarding } from './components/Onboarding.js';
import { readRailCollapsed, Sidebar } from './components/Sidebar.js';
import { useShared } from './stable-view.js';
import { AgentTabsProvider } from './agent-tabs-context.js';
import { useTabPastChat } from './tab-past-chat.js';
import { TitleBar } from './components/TitleBar.js';
import { RemoteRefusalBar } from './components/RemoteRefusalBar.js';
import { HostUpdatePrompt, type HostUpdateControl } from './components/HostUpdatePrompt.js';
import { hostBehind, type HostUpdateStep } from '../core/host-update-offer.js';
import { shownBuild } from '../core/host-version.js';
import { UpdateWindow } from './components/UpdateWindow.js';
import { Workspace, type WorkspaceOpsProps } from './components/Workspace.js';
import { PanelHostContext } from './components/PluginPane.js';
import { useArtboardWaiting } from './artboard-waiting.js';
import { rememberGone, withoutGone } from '../core/waiting.js';
import { answerGoing, useWithLeftAnswers } from './kept-answers.js';
import { readPlanOpen, writePlanOpen } from '../core/plan-column.js';
import { addTab, agentTabsOf, parseTabs, serializeTabs, workspaceViewRoute } from '../core/workspace-tabs.js';
import { FilesPanelContainer } from './components/FilesPanelContainer.js';
import { AddFromGitForm, AddWorkspacePreview, type AddPreviewView, type GithubBrowseAsk } from './components/AddWorkspacePreview.js';
import type { RepoListing } from '../core/github.js';
import { TynnProjectPicker, type TynnProjectsView } from './components/TynnProjectPicker.js';
import { WorkspaceRuntimeModal } from './components/WorkspaceRuntimeModal.js';
import { CouncilsSurface } from './components/CouncilsPage.js';
import { councilWaitingHere } from '../core/council-deck.js';
import { ASK_FOR_COUNCIL, isCouncilRoute } from '../core/council-page.js';
import { ComplianceTab, type ComplianceBodyProps } from './components/CompliancePage.js';
import { DeployTab } from './components/DeployPage.js';
import { saveBytes } from './save-bytes.js';
import { Reading } from './components/compliance-parts.js';
import { KeptPlace, KeptTabs, ShownContext } from './kept-tabs.js';
import { waitingHere } from '../core/compliance-view.js';
import type { SiteGuest } from './components/hosting-rows.js';
import type { SharedSitesView } from './shared-sites-view.js';
import { BrowserSurface, FlowsSurface, HostingSurface, KnowledgeSurface, SettingsSurface, type RemoteConnectProps } from './components/FeatureSurfaces.js';
import { InboxFlyout } from './components/InboxFlyout.js';
import type { AddedLater } from './adding.js';
import { GenieMailPage, mailCame } from './components/PersonInbox.js';
import { MAIL_KEPT_KEY } from '../core/genie-mail-keep.js';
import { mailRoute } from '../core/person-inbox.js';
import { openYours, pressOfFeature } from '../core/feature-press.js';
import { cardsWait, EMPTY_FEATURES, type ActOutcome, type FeatureAction, type FeatureData } from './features.js';
import { pressMailSetup } from './mail-setup.js';
import type { MarketplaceApi } from '../core/marketplace.js';
import { TynnTooOldContext, useTynnTooOldFocusRecheck, type TynnTooOldView } from './components/TynnTooOldNotice.js';
import type { ProviderStatus } from './components/FeatureSurfaces.js';
import { filesRoute, openFileRoute } from '../core/files-panel.js';
import { bindingsFrom } from '../core/hotkeys.js';
import { comingOf, type WorkspaceFault } from '../core/dashboard-view.js';
import { answeringFor, refusalFor, type ApprovalAnswering, type ApprovalRefusal } from '../core/approval-answering.js';
import type { Approval } from '../core/approval.js';
import type { RepoCommit } from '../core/commits.js';
import { NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge, type GenieSnapshot, type UpdateState } from './bridge.js';
import type { ToolOutputReply } from '../core/tool-row-bound.js';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { planStepInsert, type ChatInsert } from '../core/plan-pill.js';
import { chatRefLists } from '../core/chat-markup.js';
import { installScreen } from '../core/install-screen.js';
import { InstallScreen } from './components/InstallScreen.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { ConnectedHereBanner } from './components/ConnectedHereBanner.js';
import { SafeModeBanner } from './components/SafeModeBanner.js';
import { mcpRetryOf } from './components/StartHeld.js';
import { HangNoticeBar } from './components/HangNoticeBar.js';
import { RendererNoticeBar } from './components/RendererNoticeBar.js';
import { TynnEndedBar, useTynnEnded } from './components/TynnEndedBar.js';
import type { Attachment } from '../core/prompt-content.js';
import type { ChatSendOutcome } from '../core/chat-send.js';
import type { GAppListing, GAppsApi } from '../core/gapps.js';
import { dndHeader, dndToggleAction } from '../core/dnd-header.js';
import { onlyLook, onlyLookWords, type OnlyLook } from '../core/only-look.js';
import { OnlyLookLine, OnlyLookProvider, useOnlyLook } from './only-look.js';
import { useWeighBy, WeighContext } from './request-weights.js';
import { KeptAnswer } from './components/KeptAnswer.js';
import { insteadOfButton } from './start-fix.js';
import { toolsAtWork } from './toolchain-view.js';
import type { StartFailure } from '../core/claude-start-failure.js';


/**
 * The updater's state, pushed by the main process. Starts as `null` — "no updater has said
 * anything" — which the strip renders as nothing (§5), not as "no update".
 */
function useUpdateState(updates: GenieBridge['updates']): UpdateState | null {
    const [state, setState] = useState<UpdateState | null>(null);
    useEffect(() => {
        let live = true;
        // A connection that closes meanwhile: nothing has been said, and the next one is asked again (Tynn #1736).
        void updates.state().then((s) => { if (live) setState(s); }).catch((error: unknown) => console.warn('[genie] the state of Genie’s update could not be read:', error));
        const off = updates.subscribe((s) => { if (live) setState(s); });
        return () => { live = false; off(); };
    }, [updates]);
    return state;
}

/**
 * THE SHELL — chrome, route, surface, and **no effects**.
 *
 * Everything here is a function of `(route, snapshot)`. The hash listener, the bridge
 * subscription and the redirect all live in `App`, one layer out.
 *
 * That split is not tidiness. A shell that owns its own data loading can only be rendered by
 * launching Electron, so the only way to look at it is to open the app — and nobody opened
 * the app for four releases. This one renders from a plain object, which means the surfaces
 * can be asserted on, with real agents in them, in a test that runs on CI.
 *
 * ## Which surfaces the rail offers
 *
 * `available` is the honest list of what this build can render; the rail **omits** the rest
 * rather than disabling it. Each phase has to leave the app usable, and a rail offering a
 * route the shell cannot serve is the previous attempt's "built and unreachable" with the
 * arrow reversed.
 *
 * **Add a surface to that list in the same commit that makes it render, never before.**
 */

export interface ShellProps {
    route: string;
    /** How often the person asked for the chat with its key: a chat folded away in a narrow window opens (Tynn #1306). */
    chatAsked?: number | undefined;
    /** What the title bar shows: the ADDRESS (genie://{workstation}/{workspace-slug}/{tab}, core/address.ts); the route when absent. */
    address?: string | undefined;
    snapshot: GenieSnapshot;
    /** Every chat's kept draft (genie#1261, core/chat-draft-keeper.ts), handed to the chat; `'loading'` until read. */
    chatDrafts?: import('../core/chat-draft-keeper.js').ChatDraftKeeper | 'loading' | undefined;
    /** What this window types, and what another window on the chat's agent is typing (Tynn #730); `label` null = the host's own window. */
    onTyping?: ((agentId: string, text: string) => void) | undefined;
    peerTyping?: { label: string | null; text: string } | null | undefined;
    /** What each agent just did with Genie, for its Dashboard row (genie#1209). */
    rowEmoji?: Readonly<Record<string, string>> | undefined;
    /** The workspaces an agent acted in that the person has not visited since (genie#1265): their rows pulse. */
    pulsingWorkspaces?: ReadonlySet<string> | undefined;
    /** Each provider's rate limit for the Dashboard header. */
    rateLimits?: Readonly<Record<string, Headroom>> | undefined;
    /** Every known account and the standing switch offers, for the header's account chips (Tynn #483). */
    accounts?: AccountsSnapshot | undefined;
    /** One click to switch a provider's account (S9). */
    onSwitchAccount?: ((provider: string, choose?: string) => void) | undefined;
    /** Rename or forget a known account (Tynn #484). */
    onAccountsAct?: ((action: AccountsAction) => Promise<AccountsActResult>) | undefined;
    /** An API key for an account (Tynn #1452). */
    onKeepAccountKey?: OnKeepKey | undefined;
    /** The failed sign-in whose card Settings brings into view, asked for by its notice (Tynn #1452). */
    showFailureOf?: string | null | undefined;
    onFailureShown?: (() => void) | undefined;
    /** Not now on a switch offer (S8). */
    onDismissSwitchOffer?: ((id: string) => unknown) | undefined;
    /** The clock the rate limits are read against (a window past its reset reads Refreshed); tests pin it. */
    now?: number | undefined;
    /** Mail between agents for the Dashboard (genie#1209). */
    mailSignals?: readonly MailSignal[] | undefined;
    /** Workspace-level faults (a missing repo) by workspace id, from each workspace's registry; absent = none seen. */
    workspaceFaults?: Readonly<Record<string, WorkspaceFault | null | undefined>> | undefined;
    /** The fault's fix: the host's folder picker and the manifest write. Absent = the registry door. */
    onLocateRepo?: ((workspaceId: string, repo: string, theirs: Theirs) => unknown) | undefined;
    /** "Locate folder" on a workspace whose own folder is not there (host split P7). Absent = the button does nothing. */
    onLocateFolder?: ((workspaceId: string, theirs: Theirs) => unknown) | undefined;
    /** Which surfaces this build renders. The rail's rows are DERIVED from it, not parallel. */
    servable: readonly Surface[];
    /** The agent the route names, when it names one. `null` while loading or if unknown. */
    agentDetail: AgentDetail | null;
    /** Whether `agentDetail` has been looked up yet — `null` alone cannot say. */
    agentResolved: boolean;
    /** Why the agent on the page, and the one in the chat, could not be read, or are not kept up (Tynn #1260). */
    agentProblem?: AgentReadProblem | undefined;
    chatProblem?: AgentReadProblem | undefined;
    /** Why the agents and workspaces themselves could not be read, or are not kept up (Tynn #1260). */
    listProblem?: AgentReadProblem | undefined;
    selectedRowId: string | null;
    /** The chat thread the route names, when it names one. */
    chatThread: ChatThread | null;
    /** How many lines of the thread the chat shows (core/chat-window.ts), so only those are derived. */
    onChatWindowLines?: ((lines: number) => void) | undefined;
    /** Ask again for the older messages that could not be read (Tynn #1252). */
    onChatRetryEarlier?: (() => void) | undefined;
    /** The agents you last chatted with, newest first (`rememberThread`): a workspace's chat opens on the latest there. */
    openedThreads?: readonly string[] | undefined;
    /** The chat subject's session (§4.4): its approval is answered where the composer is; its running turn gets `[Stop]`. */
    chatSession?: LiveSession | null | undefined;
    /** Why the chat subject's start was really refused; `null` for a hold (Tynn #1159), which is not a refusal. */
    chatRefusal?: string | null | undefined;
    /** What the feature surfaces render from; `null` sections draw skeletons. Defaults to nothing asked yet. */
    features?: FeatureData | undefined;
    /** The list is the computer's this window shows. After a switch it is the one before's until the first answer (Tynn #1768). */
    listIsHere?: boolean | undefined;
    /** A terminal to bring to the front in its workspace (Tynn #1821), and that it is. */
    terminalAsked?: { readonly id: string; readonly workspaceId: string } | null | undefined;
    onTerminalShown?: (() => void) | undefined;
    marketplace?: MarketplaceApi | undefined;
    /** Who has access to THIS machine (Tynn #1292); absent while the window shows another one. */
    access?: import('../core/who-has-access.js').WhoHasAccessApi | undefined;
    /** Whom THIS machine is in contact with (Tynn #1555); absent while the window shows another one. */
    contacts?: import('../core/contacts-page.js').ContactsBridge | undefined;
    /** The host's GApp book, for a local window's store (GApps v2 V7). */
    gapps?: GAppsApi | undefined;
    pickGappFolder?: (() => Promise<string | null>) | undefined;
    /** A feature surface asking the main process for something. */
    onFeature?: ((action: FeatureAction) => void | Promise<ActOutcome>) | undefined;
    /**
     * A feature action whose ANSWER the caller reads (the AgentInbox flyout: a thread's history, an attachment's bytes, a
     * send's refusal). Absent = no AgentInbox in this window.
     */
    featureAsk?: ((action: FeatureAction) => Promise<FeatureData>) | undefined;
    /** The computer this window shows, for its Genie Mail (Tynn #1431): a window that opens no others shows another one in its place. */
    mailAt?: string | undefined;
    /** The host's file picker for attachments (§6.4); absent = no Attach button. */
    pickFiles?: (() => Promise<string[]>) | undefined;
    /** Says in the window, until it is closed, what came after its button was gone (Tynn #1285). */
    onLater?: ((said: AddedLater) => void) | undefined;
    /** The browser surface's box, for main to place the view over. */
    onBrowserBounds?: ((b: { x: number; y: number; width: number; height: number }) => void) | undefined;
    /** NOT DRAWN since 2026-10-19 (the chat holds the side for good); the pin model is removed in its own cleanup row. */
    pinned: PinnedPanel | null;
    onNavigate: (route: string) => void;
    /** How often the page already shown was asked for again: a link to a file at its line goes there once more (Tynn #1543). */
    pageAsked?: number | undefined;
    /** What became of the message (core/chat-send.ts): the chat's composer keeps a failed one (react-fancy 5.70). */
    onSend: (agentId: string, text: string, attachments?: readonly Attachment[], sendId?: string, machine?: string) => void | Promise<ChatSendOutcome>;
    /** What this window sent and the host's rows do not have yet (Tynn #1718). */
    chatSends?: import('../core/send-grace.js').SendGrace | undefined;
    /**
     * The answer in flight — which agent's, for which approval (core/approval-answering.ts). Each card derives its OWN
     * `answering` from this, so only the approval being answered refuses a second press; a window-wide string disabled
     * every approval after the first for the life of the window (the owner, 2026-10-22).
     */
    answeringApproval: readonly ApprovalAnswering[] | null;
    /** The host's last refusal, said on the card of the approval it refused. */
    approvalRefusal?: ApprovalRefusal | null | undefined;
    /**
     * Answer a parked approval of THIS agent — the Agent view's or the chat's, which can be different agents (the chat
     * follows the view; it used to be answered with the route's agent, so on a workspace page a chat approval went nowhere).
     * `note`: the person's words with the answer (beta.33 item 16).
     */
    onAnswerApproval: (agentId: string, optionId: string, note: string | undefined, approval: Approval | null) => void;
    /** Answering from the DECK names its agent, because the route is not on that agent. */
    /** Genie's own alert toasts (genie#1211), drawn in the same bottom-left column as the approvals, above them (Tynn #730). */
    alertToasts?: readonly AlertToast[] | undefined;
    /** Mail from agents on other workstations still going on (Tynn #1111): the title bar's right side shows it. */
    outsideExchanges?: readonly OutsideExchange[] | undefined;
    onDismissAlert?: ((id: string) => void) | undefined;
    /** An inline answer on a Deck item. The ITEM travels, because which channel it takes is decided by its id. */
    /** The answer of the host's own work goes back to the button that shows it (`DeckItem.press`). */
    onAnswerDeckItem: (item: DeckItem, optionId: string, note?: string) => unknown;
    /** A multi-part question's form, filled in place (§4.5): labels and one note per question. */
    onAnswerDeckForm?: ((item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]) => unknown) | undefined;
    /** The last refused form answer, said beside that item's Answer button. */
    deckFormRefusal?: { itemId: string; reason: string } | null | undefined;
    /** The last approval the host would not take, back with why (Tynn #1255). */
    refusedAnswer?: RefusedAnswer | null | undefined;
    /** NOT USED since 2026-10-19: the chat cannot be closed. Removed with the pin model's cleanup row. */
    onCloseChat?: (() => void) | undefined;
    /** The chat's `Restart` (or `Send now`) on an undelivered draft (§4.4, genie#1238). */
    onRestartAndSend?: ((draftId: string) => void) | undefined;
    /** Discard an undelivered chat draft, unsent. */
    onDiscardDraft?: ((draftId: string) => unknown) | undefined;
    /** Withdraw / Edit one of your queued messages in the open chat (Tynn #843): the host's `resolvePrompt`. */
    onResolveQueued?: import('../core/queued-withdraw.js').QueuedResolve | undefined;
    /** The host's councils (Tynn #867). */
    councils?: import('./bridge.js').CouncilsBridge | undefined;
    onOpenAgent: (agentId: string) => void;
    /** The Dashboard's row click: that agent's chat, docked beside the Dashboard, which stays (genie#1209). */
    onChatAgent?: ((agentId: string) => void) | undefined;
    onAddAgent: ((workspaceId: string) => void) | undefined;
    /** Open Save to repo for a workspace (Tynn #756). Absent = this host cannot save, so no button. */
    onSaveToRepo?: ((workspaceId: string) => void) | undefined;
    /** What the routed workspace's repo brings (Tynn #756): its count, and the click that opens them. */
    cloneOffers?: { workspaceId: string; count: number; onOpen: () => void } | undefined;
    /** The first-run invitation. Without it that button is a control that does nothing. */
    onAddWorkspace: (() => void) | undefined;
    onWakeWorkspace?: ((workspaceId: string) => unknown) | undefined;
    /** What came of asking its agents for a handoff, on the page of a workspace this window hibernated (Tynn #1285). */
    hibernateSaid?: string | null | undefined;
    /** The rail's Browser row opens the Genie browser window (beta.35 item 36); absent = the browser surface, as before. */
    onOpenBrowser?: (() => unknown) | undefined;
    /** The terminal half of the bridge, handed to the Workspace surface. Keyed by workspace, never agent. */
    terminals?: GenieBridge['terminals'];
    /** The file panel's half of the bridge (§4.3); the Workspace surface mounts it for `?panel=files`. */
    files?: GenieBridge['files'] | undefined;
    /** Every agent's activity feed (beta.33 item 10), for the open workspace's lanes. Absent = no host to ask. */
    activity?: GenieBridge['activity'] | undefined;
    /** Live site panels (beta.35 item 36, step 5); absent = not live in this window. */
    sitePanels?: GenieBridge['sitePanels'] | undefined;
    /** Tynn #1103: a site panel's "Open in your browser" — this machine's host sets it up when due, then this window's normal browser. */
    onOpenSiteInYourBrowser?: ((host: string, page?: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>) | undefined;
    /** The commits in a workspace's repos since a moment (an observed agent's Activity tab); absent = no section. */
    readCommits?: ((workspaceId: string, sinceMs: number) => Promise<readonly RepoCommit[]>) | undefined;
    /** A tool row's whole output, asked of the host when a person opens the row (Tynn story #386); absent = previews only. */
    loadToolOutput?: ((agentId: string, toolCallId: string) => Promise<ToolOutputReply>) | undefined;
    /** Read one image a sent message kept, from the host (Tynn #642): the chat's pills (messages are drawn only in the chat). */
    loadAttachment?: ((agentId: string, attachmentId: string) => Promise<AttachmentReply>) | undefined;
    /** What applies in a workspace (Tynn #518): the host's, in this window or another machine's. */
    /** Where a workspace's repositories run (Tynn #883): the machine's this window shows. */
    deployment?: GenieBridge['deploy'] | undefined;
    compliance?: GenieBridge['compliance'] | undefined;
    /** What waits before it is saved there, answered on the page (Tynn #519); absent = not this person's to decide. */
    onAnswerCompliance?: ComplianceBodyProps['onAnswerWaiting'];
    /** The Tynn tab's door to Tynn (genie#1295); absent = no Tynn tab in this window. */
    tynnBoard?: TynnTabHost | undefined;
    /** Why this window has none, when only the owner of the computer it shows does (Tynn #1832); said where the tab was asked for. */
    tynnClosed?: string | null | undefined;
    /** The Tynn tab's Issues (genie#1295 I1); absent = the tab has no Issues page in this window. */
    tynnIssues?: TynnIssuesHost | undefined;
    /** NOT DRAWN since 2026-10-19: a workspace's file panel shows inline or pops out. Removed with the pin model. */
    filesWorkspaceId?: string | null | undefined;
    /** Pin or unpin a workspace's file panel into the single dock slot (§4.4). */
    onToggleFilesPin?: ((workspaceId: string) => void) | undefined;
    /** Workspaces whose file panel is in its own window (§4.3): the dock holds a bar, not the panel. */
    filesPopped?: readonly string[] | undefined;
    /** The files windows that wait for the person, and about what (Tynn #1312). */
    filesWaiting?: readonly FilesWaiting[] | undefined;
    onPopOutFiles?: ((workspaceId: string) => unknown) | undefined;
    onBringBackFiles?: ((workspaceId: string) => unknown) | undefined;
    /** An agent is writing a file you have dirty (§4.3): the ask, and its lifting. */
    onPauseAgent?: ((agent: string, path: string) => void) | undefined;
    onResumeAgent?: ((agent: string, path: string) => void) | undefined;
    /** The workspace whose page this window was on, by its name, once it was removed from Genie (Tynn #1371). */
    workspaceGone?: string | null | undefined;
    onDismissWorkspaceGone?: (() => void) | undefined;
    /** The dock's notice after a pin (§4.4): a handoff or a refusal, one line under the title bar. */
    dockNotice?: DockNotice | null | undefined;
    onDismissDockNotice?: (() => void) | undefined;
    /** The docked file panel reports its dirty buffers, so the refusal is real. */
    onFilesDirtyChange?: ((dirty: boolean) => void) | undefined;
    /** The updates half of the bridge (§7); the Deck's signal strip shows it and acts on it. */
    updates?: GenieBridge['updates'];
    /** Ask Tynn again who is signed in (Tynn #1106): how "Genie is too old for Tynn" ends without a restart. */
    onTynnRecheck?: (() => unknown) | undefined;
    /** The native window buttons over the title bar (their space and colours); absent in a browser or on a phone. */
    windowChrome?: GenieBridge['windowChrome'];
    /** This window's own build, when it reads this machine's host: compared with that host's (Tynn #1129). */
    clientBuild?: string | null;
    onTakeOver?: ((agentId: string) => void) | undefined;
    /** The Take Overs being opened, and those that did not open, until read (use-take-overs.ts). */
    takeOvers?: readonly TakeOverAsk[] | undefined;
    onDismissTakeOver?: ((agentId: string) => void) | undefined;
    /** The safe-mode banner's "Send a crash report" (Tynn #386 part 4). Absent = this window cannot send one. */
    crashReport?: import('./components/SafeModeBanner.js').CrashReportPort | undefined;
    /** The workspace header's Terminal button (Tynn story #378): a throwaway terminal in a window. Absent = no button. */
    onOpenScratchTerminal?: ((workspaceId: string) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined;
    onChooseProviderProgram?: ((provider: string) => Promise<ProviderProgramChosen>) | undefined;
    /** A broken row's `Restart` (graceful) from the Dashboard — the same operation the Agent view's header offers. */
    onRestartAgent?: ((agentId: string) => unknown) | undefined;
    /** "Stop agent" — END the agent's session (§6.2 stop): the Agent view's operations menu. Not the turn's Stop. */
    onStopAgent?: ((agentId: string) => unknown) | undefined;
    /** `Stop this turn` — the Agent view's header and the chat's context line: the turn ends, the agent keeps running. */
    /** `intent`: `stop` (the default) latches the agent until the person acts; `interrupt` does not (Tynn #672 part 3). */
    onCancelTurn?: ((agentId: string, intent?: 'stop' | 'interrupt') => unknown) | undefined;
    /** `Stop this call` (Tynn #855): one hung tool call ends, the turn goes on. */
    onStopToolCall?: ((agentId: string, toolCallId: string) => void) | undefined;
    /** `Resume now` while the agent's provider login is held for its rate limit (Tynn #794). */
    onResumeLimit?: ((agentId: string) => unknown) | undefined;
    onProviderLogin?: ((agentId: string) => unknown) | undefined;
    /** An entry of a .codex/config.toml that Genie switched off, put back (Tynn #1246); `entriesOff`: those of the chat's agent, off now. */
    onPutBackEntry?: ((agentId: string, id: string) => Promise<import('../core/codex-not-used.js').CodexPutBack>) | undefined;
    entriesOff?: string | undefined;
    /** Claude Code did not start (Tynn #1218): the button of its card. */
    onFixStart?: ((agentId: string, fix: import('../core/claude-start-failure.js').StartFix) => Promise<import('./components/StartFailureCard.js').StartFixAnswer>) | undefined;
    /** `Try again` for an agent whose account the provider paused (core/account-pause.ts). */
    onAccountRetry?: ((agentId: string) => unknown) | undefined;
    /** Save now a chat that is not being saved (Tynn #1251). */
    onSaveChat?: ((agentId: string) => Promise<import('../core/not-saved.js').SaveAnswer>) | undefined;
    /** Tynn #1084: `Restart on <active> now` for an agent still on another account. */
    onMoveNow?: ((agentId: string, options?: { readonly fresh?: boolean }) => unknown) | undefined;
    /** Tynn #1089: Send all with a result each, how far it is, and the active-out line's `Switch to`. */
    onSendAllKept?: ((items: readonly import('../core/send-all.js').SendAllItem[]) => unknown) | undefined;
    sendAll?: import('../core/send-all.js').SendAllState | null | undefined;
    onSwitchToAccount?: ((accountId: string, way?: SwitchWay) => unknown) | undefined;
    /** This agent follows to the account Genie went back to, now (Tynn #1428). */
    onSwitchNow?: ((agentId: string) => Promise<AccountsActResult>) | undefined;
    /** Start an agent that is not running (the Agent view's Start). */
    onStartAgent?: ((agentId: string) => unknown) | undefined;
    /** The safe-mode banner's Start for an agent (Tynn #386): the one Restart, with its answer, so the banner says it. */
    onSafeModeStartAgent?: ((agentId: string) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined;
    onOpenPalette: () => void;
    onSelectRow: (rowId: string | null) => void;
    /** Driving another machine: the title bar's REMOTE badge. Absent on the local machine. */
    remote?: ShellRemote | undefined;
    /** What a share link's guest may do with that machine's sites (Tynn #1261); undefined = no guest's window. */
    siteGuest?: SiteGuest | undefined;
    /** The sites a one-workspace link shares, once read. */
    sharedSites?: SharedSitesView | undefined;
    /**
     * WHAT THIS WINDOW MAY SHOW (Tynn #690), from the host's welcome (core/workspace-window.ts windowScopeOf): a workstation
     * window, or ONE workspace's — that workspace and nothing of the workstation; read-only, no send or act controls.
     * Absent = a workstation window.
     */
    windowScope?: WindowScope | undefined;
    /** The client side of remote: this window driving another machine (Settings → Workstation). */
    remoteConnect?: RemoteConnectProps | undefined;
    /** Share this workstation through Tynn (Tynn #587); absent for a guest. */
    onShareWorkstation?: (() => void) | undefined;
    /** The host picker's other ways to another machine, in a dialog (Tynn #640). */
    onOpenConnectOther?: (() => void) | undefined;
    /** Agent operations (§6.2) for the Agent view; absent when this window cannot operate agents. */
    agentOps?: AgentOpsProps | undefined;
    /** Workspace operations (§6.1) for the Workspace surface; absent when this window cannot operate workspaces. */
    workspaceOps?: WorkspaceOpsProps | undefined;
    /** A folder picked and classified, awaiting confirmation — shown over the Dashboard / onboarding. */
    addPreview?: AddPreviewView | null | undefined;
    /** The confirmed add is running (parity row 25): the plan's confirm button is disabled and says so. */
    addBusy?: boolean | undefined;
    /** Add from a git URL (§6.1): the form is up, and what its two steps call. */
    addFromGit?: boolean | undefined;
    onAddWorkspaceFromGit?: (() => void) | undefined;
    onPreviewFromGit?: ((url: string) => void) | undefined;
    onConfirmAddGit?: ((url: string, parent: string) => void) | undefined;
    /** Import from Git's browser (Add workspace parity item 8): the host's listing (`null` = loading, absent = cannot list). */
    gitRepos?: RepoListing | null | undefined;
    onReloadGitRepos?: (() => void) | undefined;
    onGitGithub?: ((ask: GithubBrowseAsk) => void) | undefined;
    /** From Tynn (§6.1, Genie 1's): the person's projects to pick from (`undefined` = not picking); then the host's folder picker and the plan. */
    tynnPick?: TynnProjectsView | undefined;
    onAddWorkspaceFromTynn?: (() => void) | undefined;
    onPickTynnProject?: ((projectId: string) => void) | undefined;
    /** The project whose plan is being read after its folder was picked (Tynn #688); `null` = none. */
    tynnPlanning?: string | null | undefined;
    /** Try a failed import from Tynn again, same project and folder (Tynn #688); `undefined` = nothing to try again. */
    onRetryAdd?: (() => void) | undefined;
    onCancelTynnPick?: (() => void) | undefined;
    onConfirmAddTynn?: ((parent: string, projectId: string) => void) | undefined;
    onCancelAddGit?: (() => void) | undefined;
    onConfirmAdd?: ((path: string) => void) | undefined;
    onCancelAdd?: (() => void) | undefined;
}

/**
 * The Providers page (Settings → Agents): each agent CLI Genie runs, installed or not (Toolchain), and the first of its
 * agents that is signed out (#971) with that agent's Log in. `undefined` until Toolchain has looked.
 */
function providerStatuses(features: FeatureData, agents: readonly { id: string; name: string; provider: string; signedOut?: boolean | undefined }[], onLogin: ((agentId: string) => void) | undefined): ProviderStatus[] | undefined {
    if (!features.toolchain) return undefined;
    const tools = features.toolchain.tools;
    return [
        { provider: 'claude', name: 'Claude Code', tool: 'claude-code' },
        { provider: 'codex', name: 'Codex', tool: 'codex' },
    ].map(({ provider, name, tool }) => {
        const t = tools.find((x) => x.tool === tool);
        const out = agents.find((a) => a.provider === provider && a.signedOut === true);
        return { provider, name, installed: t && !t.unchecked && !(t.checking && t.installed === null) ? isHere(t) : null, ...(t?.unchecked ? { unchecked: t.problem ?? 'The check came to no answer.' } : {}), version: t?.installed ?? null, signedOut: out ? { agentId: out.id, agentName: out.name } : null, ...(onLogin ? { onLogin } : {}) };
    });
}

/**
 * Driving another machine (§6.8): the badge's reading, Take control, and the host's last refusal with it (Tynn #529).
 */
export type ShellRemote = {
    host: string; driver: string | null; driving: boolean; locked: boolean;
    /** The person at the host set this window to watch only (Tynn #732). */
    viewOnly?: boolean;
    /** The link itself only reads; and whether this window is the host's owner's: a lock stops everybody else (Tynn #1265). */
    readonly?: boolean; isOwner?: boolean;
    lostTo?: string | null; onTakeControl?: () => void;
    refusal?: string | null; needsBaton?: boolean; onDismissRefusal?: () => void;
    /** The host badge's Disconnect (Tynn #640). */
    onDisconnect?: () => void;
    /** The host's menu on the badge (Tynn #1108): its OWNER only. */
    update?: HostUpdateControl;
    /** The prompt under the title bar when the host is behind (Tynn #1108); absent/`null` = not shown. */
    updatePrompt?: { hostBuild: string | null; clientBuild: string | null; step: HostUpdateStep | null; onUpdate: () => void; onDismiss: () => void } | null;
} | null;

/** The dock's panels, as the notice names them (§4.4). */
const PANEL_NAME: Record<DockPanel, string> = { chat: 'chat', files: 'file panel', lists: 'lists' };

/** What a read-only workspace share's chat says where the composer would be (Tynn #690). */
const READ_ONLY_CHAT = { kind: 'blocked' as const, reason: 'You have read-only access to this workspace: you can follow its agents, not message them.' };

/** Which of a workspace's kept tabs: its Compliance goes by the workspace alone. */
const DEPLOYMENT_OF = 'deployment:';
/** Why Compliance takes no answer here, before its own words. */
export const COMPLIANCE_LOOKS: Readonly<Record<OnlyLook, string>> = { link: 'This link only reads.', view: 'This window only watches.', locked: 'Changes to this machine are blocked.' };

/** No Deck items yet: one array, so the toasts see the same list on every render until the snapshot brings one. */
const NO_DECK_ITEMS: readonly DeckItem[] = [];
const NOBODY_WAITS: readonly PairRequest[] = [];

/**
 * WHAT A WINDOW THAT MAY ONLY LOOK IS NOT GIVEN (Tynn #1265; core/only-look.ts): every handler below changes something on the
 * machine it shows, and without it its control is not drawn. The host refuses each of them all the same. A handler added to
 * ShellProps goes here or on the test's list of those that only read or stay on this machine (only-look-1265.test.tsx).
 */
export const SHELL_WRITES = [
    'onTyping', 'onSwitchAccount', 'onAccountsAct', 'onKeepAccountKey', 'onDismissSwitchOffer', 'onLocateRepo', 'onLocateFolder', 'featureAsk', 'pickFiles',
    'onAnswerDeckForm', 'onRestartAndSend', 'onResolveQueued', 'onAddAgent', 'onSaveToRepo', 'cloneOffers', 'onAddWorkspace', 'onWakeWorkspace', 'onAnswerCompliance',
    'onPauseAgent', 'onResumeAgent', 'onTynnRecheck', 'onTakeOver', 'onOpenScratchTerminal', 'onChooseProviderProgram', 'onRestartAgent',
    'onStopAgent', 'onCancelTurn', 'onStopToolCall', 'onResumeLimit', 'onProviderLogin', 'onFixStart', 'onPutBackEntry', 'onAccountRetry', 'onSaveChat', 'onMoveNow',
    'onSendAllKept', 'onSwitchToAccount', 'onSwitchNow', 'onStartAgent', 'onSafeModeStartAgent', 'onShareWorkstation', 'onAddWorkspaceFromGit', 'onAddWorkspaceFromTynn',
] as const satisfies readonly (keyof ShellProps)[];

/** What a window that may only look draws of the machine it shows. */
function lookingProps(props: ShellProps, why: string): ShellProps {
    const writes: readonly string[] = SHELL_WRITES;
    const kept = Object.fromEntries(Object.entries(props).filter(([name]) => !writes.includes(name))) as unknown as ShellProps;
    return { ...kept, onAddAgent: undefined, onAddWorkspace: undefined, onSend: () => Promise.resolve<ChatSendOutcome>({ kind: 'failed', reason: why }) };
}

/** The shell, and whether this window may act on what it shows: the same one either way, so nothing typed is lost when that changes. */
export function Shell(props: ShellProps) {
    const link = props.windowScope?.kind === 'workspace' && props.windowScope.readonly;
    const look = onlyLook(link ? { ...props.remote, readonly: true } : props.remote);
    const why = look === null ? null : onlyLookWords(look, props.remote?.host ?? null);
    return (
        <OnlyLookProvider reason={why}>
            <ShellBody {...(why === null ? props : lookingProps(props, why))} look={look} />
        </OnlyLookProvider>
    );
}

function ShellBody({
    look,
    route: askedRoute,
    pageAsked,
    windowScope = WORKSTATION_SCOPE,
    address,
    snapshot,
    chatDrafts,
    onTyping,
    peerTyping,
    rowEmoji,
    pulsingWorkspaces,
    rateLimits,
    accounts,
    onSwitchAccount,
    onDismissSwitchOffer,
    onAccountsAct,
    onKeepAccountKey,
    showFailureOf,
    onFailureShown,
    now,
    mailSignals,
    workspaceFaults,
    onLocateRepo,
    onLocateFolder,
    servable,
    features = EMPTY_FEATURES,
    listIsHere = true,
    terminalAsked = null,
    onTerminalShown,
    marketplace,
    access,
    contacts,
    gapps,
    pickGappFolder,
    onFeature = () => {},
    featureAsk,
    mailAt,
    pickFiles,
    onLater,
    onBrowserBounds,
    agentDetail: suppliedAgentDetail,
    agentResolved,
    agentProblem,
    chatProblem,
    listProblem,
    selectedRowId,
    chatThread,
    onChatWindowLines,
    onChatRetryEarlier,
    openedThreads,
    chatAsked,
    chatSession = null, chatRefusal = null,
    onNavigate,
    councils,
    onOpenAgent,
    onChatAgent: onChatAgentProp,
    onAddAgent,
    onSaveToRepo,
    cloneOffers,
    onAddWorkspace,
    onWakeWorkspace,
    hibernateSaid = null,
    onOpenBrowser,
    terminals = NO_TERMINALS,
    files = NO_FILES,
    sitePanels,
    onOpenSiteInYourBrowser,
    activity,
    filesPopped = [],
    filesWaiting = [],
    readCommits,
    loadToolOutput,
    loadAttachment,
    deployment,
    compliance,
    onAnswerCompliance,
    tynnBoard,
    tynnClosed = null,
    tynnIssues,
    onPopOutFiles,
    onBringBackFiles,
    onPauseAgent,
    onResumeAgent,
    workspaceGone = null,
    onDismissWorkspaceGone,
    dockNotice = null,
    onDismissDockNotice,
    onFilesDirtyChange,
    updates: givenUpdates = NO_UPDATES,
    onTynnRecheck,
    windowChrome,
    clientBuild = null,
    onTakeOver,
    takeOvers = [],
    onDismissTakeOver,
    crashReport,
    onOpenScratchTerminal,
    onChooseProviderProgram,
    onRestartAgent,
    onStopAgent,
    onCancelTurn,
    onStopToolCall,
    onResumeLimit,
    onProviderLogin,
    onFixStart,
    onPutBackEntry,
    entriesOff,
    onAccountRetry,
    onSaveChat,
    onMoveNow,
    onSendAllKept,
    sendAll,
    onSwitchToAccount,
    onSwitchNow,
    onStartAgent,
    onSafeModeStartAgent,
    onOpenPalette,
    onSelectRow,
    onSend,
    chatSends,
    onRestartAndSend,
    onDiscardDraft,
    onResolveQueued,
    answeringApproval,
    approvalRefusal = null,
    onAnswerApproval,
    onAnswerDeckItem,
    alertToasts,
    outsideExchanges,
    onDismissAlert,
    onAnswerDeckForm,
    deckFormRefusal,
    refusedAnswer = null,
    siteGuest,
    sharedSites,
    remote,
    remoteConnect,
    onShareWorkstation,
    onOpenConnectOther,
    agentOps,
    workspaceOps,
    addPreview,
    addBusy,
    addFromGit,
    onAddWorkspaceFromGit,
    onPreviewFromGit,
    onConfirmAddGit,
    gitRepos,
    onReloadGitRepos,
    onGitGithub,
    onAddWorkspaceFromTynn,
    onConfirmAddTynn,
    tynnPick,
    onPickTynnProject,
    tynnPlanning,
    onRetryAdd,
    onCancelTynnPick,
    onCancelAddGit,
    onConfirmAdd,
    onCancelAdd,
}: ShellProps & { look: OnlyLook | null }) {
    const hiddenWorkspaces = new Set([...(snapshot.hibernatedWorkspaces ?? []).map((w) => w.id), ...(snapshot.workspaces ?? []).filter((w) => w.asleep).map((w) => w.id)]);
    const agentDetail = suppliedAgentDetail?.agent.workspaceId && hiddenWorkspaces.has(suppliedAgentDetail.agent.workspaceId) ? null : suppliedAgentDetail;
    // Without the window's pick (a test, a remote window) a Dashboard row opens the agent's page, as before.
    const pickChat = onChatAgentProp ?? onOpenAgent;
    // What a card is about: a council's opens in the councils (Tynn #867), any other its agent's chat.
    const openItem = (item: DeckItem): void => { if (isCouncilRoute(item.link)) onNavigate(item.link); else if (item.agentId) onChatAgent(item.agentId); };
    // A workspace window shows its workspace's page or one of its agents' and nothing else (Tynn #690): any other route —
    // App redirects it — draws that page here meanwhile, never a surface of the workstation's.
    const scoped = windowScope.kind === 'workspace' ? windowScope : null;
    // It may only look (Tynn #1265): `lookingProps` has left out most of what writes; what is left is decided below.
    const readOnly = look !== null;
    /*
     * REPLACE KEY (Tynn #1452): from an agent whose API key was refused to its account's form in Settings. Which account that is, is
     * no place to come back to, so it is not in the route: the form opens once.
     */
    const [replaceKeyOf, setReplaceKeyOf] = useState<string | null>(null);
    const toReplaceKey = useCallback((accountId: string): void => { setReplaceKeyOf(accountId); onNavigate('genie://settings/providers'); }, [onNavigate]);
    const onReplaceKey = accounts?.keys && onKeepAccountKey && !scoped && !readOnly ? toReplaceKey : undefined;
    const lookWords = useOnlyLook();
    // What is the machine's own takes full control of it: one that may only look, or was given one workspace, is told who can.
    const startInstead = (failure: StartFailure | undefined) => failure && insteadOfButton(failure, remote?.host ?? 'the other machine', readOnly ? 'look' : scoped ? 'workspace' : 'all');
    /*
     * A NARROW WINDOW (Tynn #1306): the sidebar and the chat fold so the page keeps room, and open over it one at a time. The chat
     * says at that moment whether the person is in it. Fancy's own Esc layers: a menu or dialog opened since takes Esc first.
     */
    const chatInUse = useRef<() => boolean>(() => false);
    const takeInUse = useCallback((read: () => boolean): void => { chatInUse.current = read; }, []);
    const narrow = useNarrowParts(scoped === null, () => chatInUse.current());
    const { over } = narrow.parts, openFolded = narrow.open, closeFolded = narrow.close;
    useEscapeKey(closeFolded, over !== null);
    useTabPastChat(over === 'chat');
    /** A page picked in the sidebar or in the title bar: a sidebar open over the page has done its work. */
    const toPage = (to: string): void => { if (over === 'sidebar') closeFolded(); onNavigate(to); };
    /** A person's pick of a chat, from anywhere: folded away, it opens. */
    const onChatAgent = (agentId: string): void => { pickChat(agentId); openFolded('chat'); };
    const askedBefore = useRef(chatAsked);
    useEffect(() => {
        if (askedBefore.current === chatAsked) return;
        askedBefore.current = chatAsked;
        openFolded('chat');
    }, [chatAsked, openFolded]);
    /*
     * GENIE'S NOTICES AS TOASTS (Tynn #1068): Genie's own items, and anything with no agent row on the Dashboard to sit on, in
     * the same column. The board's agents: the roster's, less the hibernated or sleeping workspaces' (the Dashboard draws none
     * of those), and Genie's own agent. An INFO notice the window times out is put away with its own Dismiss.
     */
    const onBoard = useMemo(() => new Set([...snapshot.agents.filter((a) => !hiddenWorkspaces.has(a.workspaceId)).map((a) => a.id), ...(snapshot.osAgent ? [snapshot.osAgent.id] : [])]),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [snapshot.agents, snapshot.osAgent, snapshot.workspaces, snapshot.hibernatedWorkspaces]);
    const noticeFocus = useRef<HTMLDivElement | null>(null);
    const route = routeInScope(askedRoute, windowScope, snapshot.agents);
    // It may only look: nothing offers Take control, or the host's update.
    const remoteShown = remote && readOnly ? { ...remote, onTakeControl: undefined, update: undefined, updatePrompt: null } : remote;
    // A read-only share's terminals send nothing that acts (Tynn #691), wherever one is drawn. One object per bridge.
    const shownTerminals = useMemo(() => (readOnly ? readOnlyTerminals(terminals) : terminals), [readOnly, terminals]);
    const parsed = parseRoute(route);
    // This machine's own sign-in: a window that drives another, or a pop-out, does not say it.
    const tynnEnded = useTynnEnded(remote || scoped ? null : features.integrations);
    // WHAT WAITS ABOUT WHAT THE PAGE IS ON (Tynn #519, #867) is given to it. While the page draws it, it is no card over it: the
    // page says so itself (on-page.ts), and no stack below is given it.
    const councilWaiting = parsed.surface === 'councils' ? councilWaitingHere(snapshot.deckItems, parsed.council, parsed.ref) : NO_DECK_ITEMS;
    const { onPage, tell } = useDrawnOnPage();
    // A chat open over the page has its agent's approval in it, so no card lies behind it for the same one (Tynn #1306).
    const inOpenChat = over === 'chat' && chatThread ? `approval:${chatThread.agentId}` : null;
    const cardItems = useMemo(() => (onPage.size === 0 && inOpenChat === null ? snapshot.deckItems ?? NO_DECK_ITEMS : (snapshot.deckItems ?? NO_DECK_ITEMS).filter((i) => !onPage.has(i.id) && i.id !== inOpenChat)), [snapshot.deckItems, onPage, inOpenChat]);
    // The page and the chat each read their agent. Where both are on the same one, a request stands on both while either still has it,
    // so an answer takes both away in the same draw (Tynn #1316).
    const chatAsks = agentDetail && chatThread?.agentId === agentDetail.agent.id ? chatSession?.pendingApproval ?? null : null;
    const pageSession = useMemo(() => { const own = agentDetail?.session ?? null; return own && !own.pendingApproval && chatAsks ? { ...own, pendingApproval: chatAsks } : own; }, [agentDetail?.session, chatAsks]);
    // THE APPROVAL TOASTS' STATE (Tynn #730), held here because the agent's page and the chat need to know which approvals a
    // toast carries: the toast is where those are answered, and they show a marker instead of a second set of buttons.
    // An answer that came back, or a link to a notice, opens its card; and the open one is drawn, whatever arrives (toast-fold.tsx).
    const linked = parsed.surface === 'dashboard' ? parsed.item ?? null : null;
    const wanted = cardItems.find((i) => isApprovalToast(i) && refusedOn(refusedAnswer, i).refusal !== undefined) ?? cardItems.find((i) => i.id === linked && (isApprovalToast(i) || isNoticeToast(i, onBoard)));
    const { card: openCard, urgent, always } = useOpenCard(cardItems, scoped ? null : wanted?.id ?? null);
    const keptWords = useRef<KeptWords>(new Map());
    useEffect(() => { if (snapshot.deckItems) keepOnly(keptWords.current, new Set(snapshot.deckItems.map(cardWords))); }, [snapshot.deckItems]);
    const cardsHeld = !listIsHere || cardsWait(features.settings);
    const toasts = useApprovalToasts(cardItems, cardsHeld, always);
    const toastIds = useMemo(() => new Set(toasts.view.ids), [toasts.view.ids]);
    // Those with no card drawn: where the chat and the page say it is answered, they say it is behind "+N more" (Tynn #1342).
    const drawnIds = new Set(toasts.view.shown.map((i) => i.id));
    const showCard = useRef<(id: string) => void>(() => {});
    const behind: ApprovalsBehind | null = scoped || toasts.view.more === 0 ? null : { ids: new Set(toasts.view.ids.filter((id) => !drawnIds.has(id))), more: toasts.view.more, show: (id) => { toasts.expand(true); if (id !== undefined) showCard.current(id); } };
    // ONE REQUEST, ONE NOTICE (Tynn #1316): the small one is not said while the page, the request's card or the open chat has it.
    const chatHas = !narrow.parts.chatFolded || over === 'chat' ? `approval:${chatThread?.agentId ?? ''}` : null;
    const cardAlerts = alertToasts?.filter((t) => t.deckId === undefined || !(onPage.has(t.deckId) || t.deckId === chatHas || (!scoped && toastIds.has(t.deckId))));
    const notices = useNoticeToasts(cardItems, onBoard, cardsHeld, (item) => {
        if (!readOnly && dismissedByTime(item)) onAnswerDeckItem(item, 'dismiss');
    }, always);
    // OF THOSE THAT WAIT ONE CARD IS OPEN (Tynn #1744), in a small page of all of them (Tynn #1435), in the column's own order.
    const itemIds = scoped ? [] : [...toasts.view.shown, ...notices.view.shown].map((i) => i.id);
    const cardIds = [...itemIds, ...(cardAlerts ?? []).map((t) => t.id).reverse()];
    const waiting = scoped ? [] : [...toasts.view.shown, ...notices.view.shown.filter((i) => noticeClass(i) === 'action')], waits = waiting.map((i) => i.id);
    const [foot, setFoot] = useState<HTMLElement | null>(null);
    const { room: toastRoom, page: toastPage } = useToastRoom(cardIds, waits, openCard, waiting.filter(urgent).map((i) => i.id));
    showCard.current = toastRoom.onOpen;
    const inToast = (agentId: string): boolean => !scoped && toastIds.has(`approval:${agentId}`);
    // The open workspace's agents' activity feeds, kept live by the host's pushes — its Dashboard's lanes.
    const activityFeeds = useActivityFeeds(activity, parsed.surface === 'workspace' ? parsed.workspaceId : null);
    // It may only look (Tynn #1265): what the updater says is read, in Settings; its update is offered nowhere and none of its verbs is held.
    const updates = useMemo(() => (readOnly ? { ...NO_UPDATES, state: givenUpdates.state, subscribe: givenUpdates.subscribe } : givenUpdates), [readOnly, givenUpdates]);
    const updaterSays = useUpdateState(updates);
    // A cloud workstation, in its own window and its owner's (Tynn #1567): its update is started on tynn.ai and offered nowhere here.
    const onTynn = features.remote?.alwaysOn === true;
    const updateState = readOnly || onTynn ? null : updaterSays;
    useHostSays({ update: updateState ?? undefined });
    // RESTART TO INSTALL (genie#1201): the click shows the restart screen at once, before main has answered; main's
    // `installing` progress fills it in. A refused or failed install brings the window back.
    // A DECK ACTION IS NEVER A SILENT NO-OP (Tynn #600): a refused dismiss is said on its item, "Dismiss all" at the foot of the page; over when it is.
    const [deckRefusal, setDeckRefusal] = useState<{ itemId: string; reason: string } | null>(null);
    const deckAct = (itemId: string, action: FeatureAction, went?: (ok: boolean) => void): Promise<void> => {
        setDeckRefusal(null);
        return Promise.resolve(onFeature(action)).then((outcome) => {
            if (outcome && !outcome.ok) setDeckRefusal({ itemId, reason: outcome.reason });
            went?.(!outcome || outcome.ok);
        });
    };
    // A question's Dismiss, or the words left in one no longer asked, sent by the person: what they wrote is let go only once
    // it went (Tynn #1250, kept-answers.ts).
    const dismissQuestion = (item: DeckItem, notes: string[]): Promise<void> => deckAct(item.id, { kind: 'deck.dismiss', item, notes }, answerGoing(item.id));
    const tellAgent = (item: DeckItem, text: string): unknown => (item.agentId === null ? undefined : deckAct(item.id, { kind: 'inbox.send', to: item.agentId, text }, answerGoing(item.id)));
    // WHAT THE HOST SAYS IS GONE LEAVES THE DASHBOARD (Tynn issue #770): an answer or Dismiss refused as "no longer waiting"
    // drops the item from the window's list, instead of keeping it on screen with that line in red; it is forgotten once
    // the host's own list no longer carries it.
    const deckItemsNow = snapshot.deckItems ?? NO_DECK_ITEMS;
    // And one that left while the person was writing in it stays, saying so, until they close it (Tynn #1250).
    const withLeft = useWithLeftAnswers(snapshot.deckItems);
    const [deckGone, setDeckGone] = useState<ReadonlySet<string>>(() => new Set());
    useEffect(() => {
        setDeckGone((prev) => rememberGone(rememberGone(prev, deckRefusal, deckItemsNow), deckFormRefusal ?? null, deckItemsNow));
    }, [deckRefusal, deckFormRefusal, deckItemsNow]);
    // A WINDOW OF ONE WORKSPACE HAS NO DASHBOARD (Tynn #1264): with Control its page draws that workspace's agents' questions, to
    // be answered there. The agent decides whose one is, never its label; one that left while being written in has only that. A locked machine takes no answer: named only, as on View.
    const pageQuestions = scoped && !readOnly && remote?.locked !== true
        ? withoutGone(withLeft ?? NO_DECK_ITEMS, deckGone).filter((item) => {
            if (item.source !== 'agent-question' || item.agentId === null) return false;
            const agent = snapshot.agents.find((a) => a.id === item.agentId);
            return agent ? agent.workspaceId === scoped.workspaceId : item.workspaceId === scoped.workspaceId && !deckItemsNow.some((i) => i.id === item.id);
        })
        : NO_DECK_ITEMS;
    // Whose notice was pressed: this window's own (WaitsNotice), or the app's of this computer (Tynn #1817).
    const [pressedAsk, setPressedAsk] = useState<{ readonly id: string } | null>(null);
    const askPressed = useCallback((id: string) => setPressedAsk({ id }), []);
    useEffect(() => (typeof window === 'undefined' ? undefined : window.genie?.remoteWindows?.onAskPressed?.((id) => { flushSync(() => askPressed(id)); })), [askPressed]);
    const [installAsked, setInstallAsked] = useState(false);
    const askInstall = (): Promise<unknown> => {
        setInstallAsked(true);
        return updates.install().then((r) => { if (!r) setInstallAsked(false); }, (error: unknown) => { setInstallAsked(false); throw error; });
    };
    /** The step an update's button names. */
    const updateStep = (action: SignalAction): unknown => (action === 'update-download' ? updates.download() : action === 'update-check' ? updates.check() : action === 'launcher-updates' ? updates.openLauncher?.() : action === 'update-install' ? askInstall() : undefined);
    const restartScreen = installScreen(updateState, installAsked);
    // The Tynn tab's "Update Genie to use this Tynn" (PM GC-1): the same update, and the same restart screen.
    const tynnUpdates: TynnUpdateControls = {
        state: updateState,
        check: () => updates.check(),
        download: () => updates.download(),
        install: askInstall,
        openLauncher: () => updates.openLauncher?.(),
        ...(onTynn ? { onTynn } : {}),
    };
    // The update window (what is in the update): open from the header's update button until closed.
    const [updateOpen, setUpdateOpen] = useState(false);
    // An open window is itself a user action. A completed no-update answer ends that interaction, so a later
    // scheduled check cannot reopen an old window or leave an offline error in the header (#670).
    useEffect(() => {
        if (updateState?.phase === 'idle' || updateState?.phase === 'none') setUpdateOpen(false);
    }, [updateState?.phase]);
    const updateNotice = updateChip(updateState && { ...updateState, userInitiated: updateOpen || updateState.userInitiated === true });
    // GENIE TOO OLD FOR TYNN (Tynn #1106): what the host's account says, and Genie's own update, for every place Tynn shows.
    const tynnTooOld: TynnTooOldView = {
        tooOld: features.integrations?.tynn.tooOld ?? null,
        recheck: onTynnRecheck ?? null,
        hostOlder: clientBuild !== null && features.version && hostBehind({ hostBuild: features.version }, clientBuild) ? { host: shownBuild(features.version), client: clientBuild } : null,
        updates: {
            state: updateState,
            check: () => updates.check(),
            download: () => updates.download(),
            install: askInstall,
            openLauncher: () => updates.openLauncher?.(),
            ...(onTynn ? { onTynn } : {}),
        },
    };
    // Coming back to Genie while it is too old for Tynn asks Tynn again (at most once a minute).
    useTynnTooOldFocusRecheck(tynnTooOld.tooOld !== null, onTynnRecheck ?? null);
    // A workspace row's process / site indicator opened that workspace's config (Genie 1's modals).
    const [runtimeModal, setRuntimeModal] = useState<{ kind: 'processes' | 'sites'; workspaceId: string } | null>(null);
    const runtimeWorkspace = runtimeModal ? (snapshot.workspaces ?? []).find((w) => w.id === runtimeModal.workspaceId) ?? null : null;
    // The native window buttons: the space they take, and the theme's colours on them (the owner: content covered, wrong colours).
    const controlsInset = useControlsInset(windowChrome?.overlay === true);
    useOverlayColors(windowChrome);
    /** The workspace a route names, from the snapshot — `null` both for unknown and not-yet-loaded; the caller tells them apart. */
    const workspaceFor = (id: string) => snapshot.workspaces?.find((w) => w.id === id) ?? null;
    // The hibernated workspace this page is of (Tynn #1285): it is in no list the pages read, so it is looked for on its own.
    const asleepHere = parsed.surface === 'workspace' && !workspaceFor(parsed.workspaceId) ? snapshot.hibernatedWorkspaces?.find((w) => w.id === parsed.workspaceId) ?? null : null;
    // The workspace an agent's page belongs to (Tynn #805): its strip is drawn over the page.
    const agentWorkspace = parsed.surface === 'agent' ? workspaceFor(snapshot.agents.find((a) => a.id === parsed.agentId)?.workspaceId ?? '') : null;
    // The ArtBoard tab's badge on an agent's page too (Tynn #739): the strip is the same wherever you are in the workspace.
    const panelHost = useContext(PanelHostContext);
    const agentArtboardWaiting = useArtboardWaiting(agentWorkspace?.id ?? null, panelHost.artboard, panelHost.files);
    const canServe = servable.includes(parsed.surface);
    // No workspace at all: the first steps. Whoever is signed in to Tynn has the Contacts tab beside them already (Tynn #1555).
    const starting = snapshot.workspaces !== null && snapshot.workspaces.length === 0 && !snapshot.hibernatedWorkspaces?.length;
    const ownContacts = contacts && !readOnly && !scoped && (!starting || features.integrations?.tynnSignedIn === true)
        ? { api: contacts, agentOpen: chatThread?.agentId ?? null, onSignIn: () => onNavigate('genie://settings/tynn') } : undefined;
    const firstSteps = !starting ? null : (
        <Onboarding
            state={{
                workspaces: snapshot.workspaces?.length ?? 0,
                agents: snapshot.agents.length,
                // Providers come from the toolchain scan when one has run; until then NOT a line. One that could not be checked is not missing.
                providers: features.toolchain ? features.toolchain.tools.filter((t) => (t.tool === 'claude-code' || t.tool === 'codex') && isHere(t)).map((t) => t.tool) : null,
                // Signed in to GitHub as the GitHub sign-in read it (main/github-account.ts); `null` until read.
                githubConnected: features.integrations ? features.integrations.github.status === 'signed-in' : null,
                // Signed in to Tynn when the integrations section says so; `null` until it has been read.
                // Not called optional beside the bar that says Tynn ended it.
                tynnSignedIn: tynnEnded.shown ? null : features.integrations?.tynnSignedIn ?? null,
            }}
            onAddWorkspace={onAddWorkspace}
            onAddWorkspaceFromGit={onAddWorkspaceFromGit}
            onAddWorkspaceFromTynn={onAddWorkspaceFromTynn}
            onAddAgent={() => { const w = snapshot.workspaces?.[0]; if (w) onAddAgent?.(w.id); }}
            onNavigate={onNavigate}
        />
    );
    /** The AgentInbox flyout rides the route (`inbox=`, core/route.ts): open on the threads (`''`), a thread, a message; or closed. */
    const inboxOpen = parsed.inbox !== undefined && parsed.inbox !== null;
    const openInbox = (value: string | null): void => onNavigate(formatRoute({ ...parsed, inbox: value }));

    /*
     * THE CHAT IS A COLUMN OF THE ROW, beside the page (the owner, 2026-10-19: "the chat still covers up the UX. Chat cannot
     * be closed PERIOD"). It used to float over the page (`position: absolute`), each page making room with a margin on
     * every child but its view header — and since agents open inside their workspace a page has two headers; the first was
     * measured, so the agent's own header ran on under the chat. A column cannot cover anything, however a page nests.
     * Always there: its width is the person's (Tynn #798), remembered and dragged live.
     */
    // THE ACTIVE PLAN COLUMN, open or hidden (beta.33 item 11): toggled from the workspace tab row, remembered on this device.
    const [planOpen, setPlanOpen] = useState(() => readPlanOpen(typeof window === 'undefined' ? null : (() => { try { return window.localStorage; } catch { return null; } })()));
    const setPlanColumn = (open: boolean): void => {
        setPlanOpen(open);
        writePlanOpen(typeof window === 'undefined' ? null : (() => { try { return window.localStorage; } catch { return null; } })(), open);
    };
    /**
     * A PLAN STEP INTO THE CHAT (genie#1280): its chat icon puts the step into that agent's draft as a pill. The click is the
     * person's, so the composer is focused after the insert; nothing automatic does that (genie#1235). On an agent's page
     * the chat is already that agent's (core/chat-scope.ts chatSubjectFor); from anywhere else the click opens the agent.
     */
    const [chatInsert, setChatInsert] = useState<ChatInsert | null>(null);
    // The clock the rate limits are read against: a window past its reset reads Refreshed, not its last figure (Tynn #478).
    const limitsNow = useNow(true, now, 30_000);
    const insertSeq = useRef(Date.now());
    const insertInto = (agentId: string, insert: (seq: number) => ChatInsert): void => {
        insertSeq.current += 1;
        setChatInsert(insert(insertSeq.current));
        openFolded('chat');
        if (chatThread?.agentId !== agentId && !(parsed.surface === 'agent' && parsed.agentId === agentId)) onNavigate(`genie://agent/${encodeURIComponent(agentId)}`);
    };
    const discussStep = (agentId: string, step: string): void => insertInto(agentId, (seq) => planStepInsert(agentId, step, seq));
    /** The Councils page's "Ask an agent" (Tynn #867): its chat opens with the ask in its box, and nothing is sent. */
    const askForCouncil = (agentId: string): void => insertInto(agentId, (seq) => ({ agentId, seq, pill: { id: `ask-council-${seq}`, ...ASK_FOR_COUNCIL }, focus: true }));
    /** Compliance asks the workspace's own agent (Tynn #518): the words go into its draft, as a plan step does, and the person sends them. */
    const askAgent = (agentId: string, text: string, label: string): void => {
        insertSeq.current += 1;
        setChatInsert({ agentId, seq: insertSeq.current, pill: { id: `ask-${insertSeq.current}`, text, label }, focus: true });
        onChatAgent(agentId);
    };
    /** Whom a workspace's tab can ask: the agent the chat is with when it is of that workspace, else the workspace's default, else its first. */
    const agentToAsk = (workspaceId: string) => {
        const whom = chatSubjectInScope(chatThread?.agentId ?? null, { kind: 'workspace', workspaceId, readonly: false }, snapshot.agents, snapshot.workspaces);
        return snapshot.agents.find((a) => a.id === whom);
    };
    /** One place of it, opened from the chat. */
    const [deployAt, setDeployAt] = useState<{ readonly workspaceId: string; readonly placeId: string; readonly seq: number } | null>(null);
    const openDeployment = (workspaceId: string, placeId: string): void => {
        setDeployAt((was) => ({ workspaceId, placeId, seq: (was?.seq ?? 0) + 1 }));
        onNavigate(workspaceViewRoute(workspaceId, 'deployment'));
    };
    /** One workspace's Deployment tab (Tynn #883). */
    const deploymentOf = (workspaceId: string) => {
        const agent = agentToAsk(workspaceId), one = (a: { readonly id: string; readonly name: string }) => ({ name: a.name, run: (text: string, label: string) => askAgent(a.id, text, label) });
        const to = (name: string) => { const a = snapshot.agents.find((x) => x.workspaceId === workspaceId && x.name === name); return a && one(a); };
        return (
            <ErrorBoundary surface="Deployment" resetKeys={[workspaceId]}>
                <DeployTab bridge={deployment} workspaceId={workspaceId} open={deployAt?.workspaceId === workspaceId ? deployAt : undefined} ask={agent && !readOnly ? { ...one(agent), to } : undefined}
                    onSave={(name, text) => saveBytes(name, [new TextEncoder().encode(text)])} />
            </ErrorBoundary>
        );
    };
    /** One workspace's Compliance tab (Tynn #1290). */
    const complianceOf = (workspaceId: string) => {
        const agent = agentToAsk(workspaceId);
        return (
            <ErrorBoundary surface="Compliance" resetKeys={[workspaceId]}>
                <ComplianceTab
                    bridge={compliance}
                    workspaceId={workspaceId}
                    ask={agent && !readOnly ? { name: agent.name, run: (text) => askAgent(agent.id, text, 'Mend the compliance profile') } : undefined}
                    onOpenFile={(path, line) => onNavigate(openFileRoute(workspaceId, path, line))}
                    // Settings are those of the machine this window shows; one given a single workspace has none.
                    onNavigate={scoped || readOnly ? undefined : onNavigate}
                    waiting={waitingHere(snapshot.deckItems, workspaceId)}
                    onAnswerWaiting={onAnswerCompliance}
                    readOnly={look === null ? null : COMPLIANCE_LOOKS[look]}
                />
            </ErrorBoundary>
        );
    };
    const onInserted = useCallback((seq: number) => setChatInsert((now) => (now?.seq === seq ? null : now)), []);
    // The SAVED width (the person's), and the width it is DRAWN at: derived from it and the window on every paint and resize,
    // never written back (Tynn #787: the dock opened at 520 in a 1024 px window and squeezed the view under its 560 px).
    const [chatDockWidth, setChatDockWidth] = useState(() => readChatDockWidth(typeof window === 'undefined' ? null : (() => { try { return window.localStorage; } catch { return null; } })()));
    const viewportWidth = useViewportWidth();
    const [railCollapsed, setRailCollapsed] = useState(() => readRailCollapsed(typeof window === 'undefined' ? null : (() => { try { return window.localStorage; } catch { return null; } })()));
    const chatKeeps = chatKeep(scoped !== null ? 0 : railCollapsed || narrow.parts.sidebarFolded ? RAIL_FOLDED : RAIL_WIDTH);
    const chatDockDrawn = chatDockDrawnWidth(chatDockWidth, viewportWidth, chatKeeps);
    const chatPlace = !narrow.parts.chatFolded ? 'docked' : over === 'chat' ? 'over' : 'folded';

    /**
     * The approval the FLYOUT may answer — only when this chat is the composer for the agent
     * the approval belongs to. `approvalPlacement`'s decision, applied at the other end.
     *
     * Hoisted rather than inlined because a JSX expression container cannot sit between
     * attributes, and the reasoning is worth more than the saved line.
     */
    // The chat is the composer for ITS subject wherever the view is, so the approval comes from the subject's own session
    // (the Agent view shows the marker) — not only when the routed agent happens to be the subject.
    const chatApproval = chatThread ? chatSession?.pendingApproval ?? (agentDetail?.agent.id === chatThread.agentId ? agentDetail.session?.pendingApproval ?? null : null) : null;
    // `Stop this turn` in the chat: only while its agent's turn runs AND can be stopped with the agent kept — the same
    // rule as the Agent view's header (`turnStopOffered`). Never the session's stop (the owner, 2026-10-15).
    const chatTurnStop = chatThread !== null && onCancelTurn !== undefined && turnStopOffered(chatSession);
    // Which workspace the chat talks to, against the one on screen (core/chat-scope.ts; the owner's beta.26 report): another
    // workspace's agent is NAMED in the composer, and a workspace with no agent to message has no composer at all.
    // One that may only look has nothing to type into: the reason in the composer's place, which keeps what was typed.
    const scope = readOnly ? (scoped?.readonly ? READ_ONLY_CHAT : { kind: 'blocked' as const, reason: `${lookWords ?? ''} You can follow the agents, not message them.`.trim() }) : chatScope({ ...parsed, chat: chatThread?.agentId ?? parsed.chat }, snapshot.agents, snapshot.workspaces);
    // The chat agent's workspace — where a file it names lives. Genie's own chat has none (`__genie__`).
    const chatWorkspaceId = ((): string | null => {
        const ws = snapshot.agents.find((a) => a.id === chatThread?.agentId)?.workspaceId ?? null;
        return ws && ws !== '__genie__' ? ws : null;
    })();
    // What a pill in the chat or the Stream may name (genie#1263): one object until an id or a name changes, so a
    // memoised reply is not re-rendered by every push.
    const refLists = chatRefLists(snapshot.agents, snapshot.workspaces ?? []);
    const chatRefs = useMemo(() => ({ agents: refLists.agents, workspaces: refLists.workspaces }), [refLists.key]);
    // WORKSPACE COLOURS (genie#1300): every surface below reads its recipient's colour from here.
    // The same object while every colour is the same (genie#1340): a context value, so a new-but-equal map would redraw every
    // consumer — the chat among them — for each estate push, memoised or not.
    const colorMap = useShared(useMemo(() => workspaceColorMap(snapshot), [snapshot.workspaces, snapshot.agents]));
    // THE RUNNING FLOWS in the header (Tynn #707). A failed or held end lingers a few seconds, so the clock ticks only while one is reported.
    const flowsLive = snapshot.signals.flowsLive ?? [];
    const flowsEnded = snapshot.signals.flowsEnded ?? [];
    useNow(flowsEnded.length > 0, undefined, 1000); // the tick re-renders the bar, which reads the clock below
    // The workspace on screen — its own page, or the page of one of its agents — named with its colour in the title bar.
    const onScreen = workspaceFor(routeWorkspace(route, snapshot.agents) ?? '');
    /** Trust a workspace from an approval card that asks only because it isn't trusted (Tynn #618): the trust step's own action. */
    const trustFromCard = (workspaceId: string | null): (() => Promise<unknown>) | undefined => {
        const workspace = workspaceId ? workspaceFor(workspaceId) : null;
        return workspace ? () => Promise.resolve(onFeature({ kind: 'workspace.trust', workspaceId: workspace.id, workspacePath: workspace.path })) : undefined;
    };
    const [gappList, setGappList] = useState<readonly GAppListing[] | null>(null);
    const refreshGapps = useCallback(async (): Promise<void> => {
        if (!gapps) return;
        // A list the host could not give leaves what was shown, or shows none rather than loading for ever.
        try { setGappList(await gapps.list()); } catch { setGappList((shown) => shown ?? []); }
    }, [gapps]);
    // Live across windows (Tynn #596): the book changed, here or in another window, so read it again.
    useEffect(() => (gapps ? gapps.onChanged(() => { void refreshGapps(); }) : undefined), [gapps, refreshGapps]);
    const onScreenId = onScreen?.id ?? null;
    const onScreenName = onScreen ? (onScreen.name ?? folderName(onScreen.path)) : null;
    const gappStore = useMemo(() => (gapps && pickGappFolder ? {
        apps: gappList,
        actions: { api: gapps, pickFolder: pickGappFolder, refresh: refreshGapps, workspace: onScreenId !== null && onScreenName !== null ? { id: onScreenId, name: onScreenName } : null },
    } : { apps: [] as readonly GAppListing[] }), [gapps, pickGappFolder, gappList, refreshGapps, onScreenId, onScreenName]);

    const dndView = dndHeader(features.settings.values);
    const weigh = useWeighBy(readOnly ? undefined : councils);

    return (
        <WorkspaceColorsContext.Provider value={colorMap}>
        <TynnTooOldContext.Provider value={tynnTooOld}>
        <ApprovalsBehindContext.Provider value={behind}>
        <WeighContext.Provider value={weigh}>
        <div className="flex h-full flex-col bg-[var(--bg-0)] text-[var(--fg-1)]">
            <TitleBar
                route={scoped ? route : address ?? route}
                controlsInset={controlsInset}
                workstation={snapshot.workstation}
                remote={remoteShown}
                scopedHome={scoped ? workspaceHome(scoped.workspaceId) : undefined}
                share={onShareWorkstation && !scoped ? { onShare: onShareWorkstation } : undefined}
                onNavigate={toPage}
                onOpenPalette={onOpenPalette}
                paletteKey={bindingsFrom(features.settings.values).commandWindow ?? undefined}
                update={scoped ? null : updateNotice}
                version={scoped ? null : features.version ?? null}
                // "Genie" and the build number open What's New (Tynn #1075): the window Help → What's new opens, over the page.
                onOpenWhatsNew={scoped || readOnly ? undefined : () => onFeature({ kind: 'whatsNew.show' })}
                onOpenUpdate={() => {
                    // Under the launcher (L6) the pill is its offer: its own Updates window opens, never Genie's download.
                    if (updateNotice?.action === 'launcher-updates') { void updates.openLauncher?.(); return; }
                    setUpdateOpen(true); void updates.notes?.();
                }}
                // THE AGENTINBOX among the header's system icons (beta.33 item 19): it opens and closes the flyout.
                outside={outsideExchanges && outsideExchanges.length > 0 ? { exchanges: outsideExchanges, onOpen: featureAsk && !scoped ? () => openInbox('') : undefined } : undefined}
                inbox={featureAsk && !scoped ? { unread: features.inbox ? features.inbox.unread.length : null, open: inboxOpen, onToggle: () => openInbox(inboxOpen ? null : '') } : undefined}
                workspace={onScreen ? { name: onScreen.name ?? folderName(onScreen.path), color: onScreen.color ?? null } : null}
                flows={flowsLive.length > 0 || flowsEnded.length > 0 ? { live: flowsLive, ended: flowsEnded, now: Date.now(), workspaceId: scoped ? scoped.workspaceId : null, ...(readOnly ? {} : { onOpen: (flowId: string) => onFeature({ kind: 'flows.openEditor', flowId }), onStop: (flowId: string) => onFeature({ kind: 'flows.stop', flowId }) }) } : undefined}
                // CONNECT TO ANOTHER MACHINE among the same icons (genie#1278 C1; Genie 1's Hosts button): not in a window that
                // already shows another machine (Genie 1 hid it in a host window). Every machine has it, whatever its role (Tynn #423).
                connect={remote || scoped || !remoteConnect ? undefined : { workstations: remoteConnect.tynnWorkstations ?? null, onOpenWorkstation: remoteConnect.onOpenWorkstation, onOpenLink: remoteConnect.onOpenLink, onRefresh: remoteConnect.onRefresh, onRecheck: remoteConnect.onRecheck, refresh: remoteConnect.refresh, onOpenOther: onOpenConnectOther }}
                // THE GAPP STORE (GApps D5, Tynn #468): the GApps icon opens it, over the host's book (V7) in a local window.
                gapps={scoped || readOnly ? undefined : gappStore}
                // DO NOT DISTURB (Tynn #655): Settings → General's own setting, read from this window's host snapshot and
                // written through its feature channel — so a window on another machine shows and sets that machine's.
                dnd={dndView && !scoped && !readOnly ? { view: dndView, onToggle: () => onFeature(dndToggleAction(dndView.on)) } : undefined}
                // THE ACCOUNT PILLS (Tynn #949): in the title bar, beside the workstation name, so they are on every view.
                accountPills={scoped ? undefined : { limits: rateLimits ?? {}, accounts, onSwitchAccount, onDismissSwitchOffer, onAccountsAct, onKeepAccountKey, onOpenSettings: () => onNavigate('genie://settings/providers'), now }}
            />
            {remoteShown?.onTakeControl ? (
                <RemoteRefusalBar refusal={remoteShown.refusal ?? null} needsBaton={remoteShown.needsBaton === true && !remoteShown.driving} driver={remoteShown.driver} onTakeControl={remoteShown.onTakeControl} onDismiss={() => remoteShown.onDismissRefusal?.()} />
            ) : null}
            {/* AN OUT-OF-DATE HOST (Tynn #1108): offered to its owner on connection, with its update's progress and result. */}
            {remoteShown?.updatePrompt ? (
                <HostUpdatePrompt host={remoteShown.host} hostBuild={remoteShown.updatePrompt.hostBuild} clientBuild={remoteShown.updatePrompt.clientBuild} step={remoteShown.updatePrompt.step} onUpdate={remoteShown.updatePrompt.onUpdate} onDismiss={remoteShown.updatePrompt.onDismiss} />
            ) : null}
            {/* WHAT IS IN THIS UPDATE (Genie 1's upgrade window; the owner, 2026-10-19), opened from the header's update button. */}
            {updateOpen && updateNotice && !scoped ? (
                <UpdateWindow
                    update={updateNotice}
                    onClose={() => setUpdateOpen(false)}
                    onAction={updateStep}
                />
            ) : null}
            {restartScreen && !scoped ? <InstallScreen screen={restartScreen} onForce={() => updates.forceDrain?.()} onCancelMove={() => updates.forceDrain?.('cancel-moves')} /> : null}
            {/* A workspace's background processes or sites, from its row's indicator (Genie 1's modals). */}
            {runtimeModal && runtimeWorkspace && (!scoped || runtimeModal.kind === 'sites') ? (
                <WorkspaceRuntimeModal guest={siteGuest} shared={scoped ? sharedSites ?? { sites: [], refusal: null } : undefined} kind={runtimeModal.kind} workspace={runtimeWorkspace} data={features} onAction={onFeature} onClose={() => setRuntimeModal(null)} />
            ) : null}

            {/* THE WORKSPACE THIS WINDOW WAS ON IS GONE (Tynn #1371): said until it is closed, for the person may not be looking now. */}
            {workspaceGone !== null ? (
                <div role="status" data-workspace-gone="" className="flex min-h-8 shrink-0 items-center gap-3 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1 text-[12px] text-[var(--fg-2)]">
                    <Icon name="circle-alert" size="xs" className="text-[var(--warning)]" />
                    <span className="min-w-0 flex-1 break-words">{workspaceGone} was removed from Genie, so this window went to the Dashboard.</span>
                    <Button variant="ghost" size="xs" icon="x" type="button" data-action="dismiss-workspace-gone" aria-label="Dismiss" onClick={() => onDismissWorkspaceGone?.()} className="h-auto p-0 text-[var(--fg-4)] hover:bg-transparent hover:text-[var(--fg-2)]" />
                </div>
            ) : null}

            {/* THE DOCK'S NOTICE (§4.4): a second pin replaces the first VISIBLY; a refusal says why and offers pop-out. */}
            {dockNotice?.kind === 'kept' ? (
                <KeptAnswer key={dockNotice.agentId} agentId={dockNotice.agentId} name={dockNotice.name} onStart={!readOnly && onStartAgent ? () => onStartAgent(dockNotice.agentId) : undefined} onClose={() => onDismissDockNotice?.()} />
            ) : dockNotice ? (
                <div data-dock-notice={dockNotice.kind} className="flex min-h-8 shrink-0 items-center gap-3 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 text-[12px] text-[var(--fg-2)]">
                    <Icon name={dockNotice.kind === 'refused' ? 'circle-alert' : dockNotice.kind === 'held' ? 'loader' : dockNotice.kind === 'left' ? 'circle-check' : 'arrow-right-left'} size="xs" className={dockNotice.kind === 'refused' ? 'text-[var(--warning)]' : dockNotice.kind === 'held' ? 'animate-spin text-[var(--fg-3)]' : 'text-[var(--fg-3)]'} />
                    <span className={`min-w-0 flex-1 ${dockNotice.kind === 'left' ? 'break-words py-1' : 'truncate'}`}>
                        {dockNotice.kind === 'replaced'
                            ? `The ${PANEL_NAME[dockNotice.replaced]} is no longer pinned; the ${dockNotice.pinned ? PANEL_NAME[dockNotice.pinned] : 'dock'} took the dock.`
                            : dockNotice.reason}
                    </span>
                    {dockNotice.kind === 'refused' && dockNotice.workspaceId && onPopOutFiles ? (
                        <HostButton action="files.window" of={dockNotice.workspaceId} during="notice" size="xs" type="button" data-action="pop-out-files" data-workspace={dockNotice.workspaceId} run={() => onPopOutFiles(dockNotice.workspaceId!)} className="rounded-md border border-[var(--border-1)] px-2 py-0.5 text-[11px] hover:bg-[var(--bg-2)]">Pop the file panel out</HostButton>
                    ) : null}
                    <Button variant="ghost" size="xs" icon="x" type="button" data-action="dismiss-dock-notice" aria-label="Dismiss" onClick={() => onDismissDockNotice?.()} className="h-auto p-0 text-[var(--fg-4)] hover:bg-transparent hover:text-[var(--fg-2)]" />
                </div>
            ) : null}

            {takeOvers.map((ask) => <TakeOverNotice key={ask.agentId} ask={ask} nodes={features.toolchain?.node?.managed.length} name={snapshot.agents.find((a) => a.id === ask.agentId)?.name ?? 'the agent'} onAgain={onTakeOver} onSignIn={onProviderLogin} onNavigate={onNavigate} onClose={onDismissTakeOver} />)}

            {/* TYNN ENDED THIS SIGN-IN (Tynn #1587): until they sign in again or close it. */}
            {tynnEnded.shown ? <TynnEndedBar waiting={tynnEnded.waiting} onGo={() => onNavigate('genie://settings/tynn')} onAction={onFeature} onClose={tynnEnded.close} /> : null}

            {/* SOMEONE IS CONNECTED TO THIS MACHINE (Tynn #726): on the machine being reached, never on a window driving another. */}
            {remote ? null : <ConnectedHereBanner remote={features.remote} onAction={onFeature} onNavigate={onNavigate} />}

            {/* SAFE MODE (Tynn #386): after an unclean end nothing was started; one line, Start everything, and Choose… for each thing that ran (#841). */}
            {scoped ? null : <>
            <SafeModeBanner
                view={snapshot.safeMode}
                machine={remote?.host}
                estate={{
                    workspaces: [...(snapshot.workspaces ?? []).map((w) => ({ id: w.id, name: w.name ?? folderName(w.path), color: w.color })), ...(snapshot.osAgent ? [{ id: snapshot.osAgent.workspaceId, name: 'Genie' }] : [])],
                    agents: snapshot.osAgent ? [...snapshot.agents, snapshot.osAgent] : snapshot.agents,
                    processes: features.hosting?.processes ?? [],
                    sites: features.hosting?.sites ?? [],
                    agentsRead: snapshot.workspaces !== null,
                }}
                onStart={async (kind, id) => {
                    if (kind === 'agent') return onSafeModeStartAgent ? onSafeModeStartAgent(id) : { ok: false, reason: 'Genie is not connected.' };
                    const done = (await onFeature(kind === 'process' ? { kind: 'hosting.restartProcess', processId: id } : { kind: 'hosting.startSite', siteId: id })) as ActOutcome | undefined;
                    return done ?? { ok: true };
                }}
                onLeave={async () => ((await onFeature({ kind: 'safeMode.leave' })) as ActOutcome | undefined) ?? { ok: true }}
                crashReport={crashReport}
            />

            {/* THE REOPENED WINDOW (Tynn #386): a hung window was ended and this one started — the agents kept running. */}
            <HangNoticeBar
                notice={snapshot.hangNotice}
                onStopAll={async () => ((await onFeature({ kind: 'hangNotice.stopAll' })) as ActOutcome | undefined) ?? { ok: true }}
                onDismiss={async () => ((await onFeature({ kind: 'hangNotice.dismiss' })) as ActOutcome | undefined) ?? { ok: true }}
                crashReport={crashReport}
            />

            {/* THE BROUGHT-BACK PAGE (Tynn #386): this window's page ended and was reloaded — the agents kept running. */}
            <RendererNoticeBar
                notice={snapshot.rendererNotice}
                onDismiss={async () => ((await onFeature({ kind: 'rendererNotice.dismiss' })) as ActOutcome | undefined) ?? { ok: true }}
                crashReport={crashReport}
            />
            </>}

            <div className="relative flex min-h-0 flex-1">
                {/*
                 * THE CHROME HAS BOUNDARIES OF ITS OWN (Tynn #662 soak, issue #712): the rail, the pair prompt, the strip above
                 * an agent's page and the approval toasts sat outside every surface's boundary, so one of them failing to draw
                 * (react-fancy's TabsList looping, React #185) took the WHOLE window to "Genie failed to draw". Each is its own
                 * card now, with Retry and the error in Genie's log; the page and the chat beside it keep working.
                 */}
                {scoped ? null : <>
                <ErrorBoundary surface="Sidebar">
                <Sidebar
                    // An old address still names the page the Inbox was a panel over (Tynn #1258): the Inbox's row is the lit one.
                    route={parsed.surface === 'mail' ? formatRoute(parsed) : route}
                    // The badge is what is WAITING on you (§4.5) — a finished agent's handoff is read, not resolved.
                    deckCount={snapshot.deckItems === null ? null : needsYouCount(snapshot.deckItems, [...snapshot.agents.filter((a) => onBoard.has(a.id)), ...(snapshot.osAgent ? [snapshot.osAgent] : [])])}
                    deckStaleCount={snapshot.deckItems === null ? null : earlierRuns(snapshot.deckItems).length}
                    // Genie 1's row: the pulse from the agents' sessions, and the process / site indicators from Hosting.
                    workspaces={[...railWorkspaces(snapshot.workspaces ?? [], snapshot.agents, { processes: features.hosting?.processes ?? [], sites: features.hosting?.sites ?? [] }), ...(snapshot.hibernatedWorkspaces ?? []).map((workspace) => ({ ...workspace, count: null, alert: null }))]}
                    onWakeWorkspace={onWakeWorkspace}
                    narrow={narrow.parts.sidebarFolded ? { over: over === 'sidebar', onOver: (open) => { if (open) openFolded('sidebar'); else closeFolded(); } } : undefined}
                    onCollapse={setRailCollapsed}
                    onOpenProcesses={(workspaceId) => setRuntimeModal({ kind: 'processes', workspaceId })}
                    onOpenSites={(workspaceId) => setRuntimeModal({ kind: 'sites', workspaceId })}
                    // On an agent's page its workspace stays the highlighted row (Tynn #805).
                    currentWorkspaceId={routeWorkspace(route, snapshot.agents)}
                    // Where an agent acted and the person has not been since (genie#1265).
                    pulsing={pulsingWorkspaces}
                    // The mail is read through the host's own action, which a window that may only look is refused (Tynn #1265).
                    available={readOnly ? railSurfacesFor(servable).filter((s) => s !== 'mail') : railSurfacesFor(servable)}
                    onNavigate={toPage}
                    // Add a workspace from the rail, any time (Tynn #283): the same flow as the Dashboard's.
                    onAddWorkspace={onAddWorkspace}
                    onOpenBrowser={onOpenBrowser}
                    // A provider limit running low lights the Dashboard row, from any page (genie#1268): the ACTIVE account's
                    // figures, never another account's (Tynn #753).
                    rateLimitAlert={rateLimitAlert(headerLimits(rateLimits ?? {}, accounts), limitsNow)}
                    // A paired device close to expiring: a yellow ! on Settings, naming it and the date (q_8c07b142).
                    settingsAlert={deviceExpiryAlert(features.remote?.devices ?? [], Date.now())}
                    // People on this machine's own list who are not let in yet (Tynn #1117); its list is in its own window only.
                    notLetIn={!remote && features.remote?.tynnWorkstation?.registered ? features.remote.tynnWorkstation.notLetIn ?? null : null}
                    // Genie Mail's unread count, on the Inbox row (Tynn #742).
                    unreadMail={features.mail?.unread ?? null}
                />
                </ErrorBoundary>
                {/* A press beside the open sidebar closes it, over a hosted site too: a press inside one never reaches this window. */}
                {over === 'sidebar' ? <Button data-narrow-cover="" variant="ghost" labelClassName="contents" type="button" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={closeFolded} className="absolute inset-y-0 left-12 z-20 h-auto cursor-default rounded-none p-0 hover:bg-transparent active:bg-transparent" style={{ width: `calc(100% - 3rem - ${narrow.parts.chatFolded ? CHAT_FOLDED : chatDockDrawn}px)` }} /> : null}
                {/* "Pair this device?" — on every page, never focused (q_8c07b142). A remote window's snapshot carries none, but for the owner of a
                    cloud workstation, where nobody sits (Tynn #1117). */}
                <ErrorBoundary surface="Pair prompt">
                <PairPrompt
                    requests={features.remote?.pairRequests ?? []}
                    first={pressedAsk}
                    elsewhere={remote !== undefined && remote !== null}
                    onAnswer={(id, allow) => (featureAsk ? featureAsk({ kind: 'remote.answerPair', id, allow }) : Promise.resolve(onFeature({ kind: 'remote.answerPair', id, allow })))}
                />
                <WaitsNotice requests={features.remote?.pairRequests ?? NOBODY_WAITS} elsewhere={remote !== undefined && remote !== null} settings={features.settings.values ?? null} unread={features.settings.waiting === true} onPressed={askPressed} />
                </ErrorBoundary>
                </>}

                {/* THE PAGE COLUMN: the content beside the rail and BEFORE the chat dock - the approval toasts sit bottom-left inside it, so they are clear of the sidebar nav and can never reach the chat input (Tynn #730). */}
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div ref={toastPage} data-toast-region="" className="relative flex min-h-0 min-w-0 flex-1">
                <PageFootContext.Provider value={foot}>
                <OnPageContext.Provider value={tell}>
                <KeptTabs keep={(id) => snapshot.workspaces === null || workspaceFor(id.replace(DEPLOYMENT_OF, '')) !== null} draw={(id) => (id.startsWith(DEPLOYMENT_OF) ? deploymentOf(id.slice(DEPLOYMENT_OF.length)) : complianceOf(id))}>
                {/* On the Dashboard the scroll bar's room is kept when there is none: a tab with few rows is as wide as one with many, so
                    choosing a tab, or a row that comes or goes, moves nothing under the mouse (Tynn #1555). On an agent's page too: a card that comes
                    gives the page a scroll bar while the agent works, and no button of its bar or its row may move or go for that (Tynn #1664). */}
                <main className={`min-w-0 flex-1 overflow-auto ${parsed.surface === 'dashboard' || parsed.surface === 'agent' ? '[scrollbar-gutter:stable]' : ''}`}>
                    {/* THE LIST ITSELF COULD NOT BE READ (Tynn #1260): said, in place of loading for good; over a list that stands still, one line. */}
                    {listProblem ? (snapshot.workspaces === null ? (
                        <div data-surface="agents-unread" className="flex h-full flex-col items-center justify-center">
                            <AgentReadState name={remoteShown?.host ?? 'This machine'} what="agents" problem={listProblem} />
                        </div>
                    ) : <div data-surface="agents-stale" className="sticky top-0 z-10 bg-[var(--bg-1)]"><AgentReadLine name={remoteShown?.host ?? 'This machine'} problem={listProblem} /></div>) : null}
                    {/*
                     * A route this build cannot serve renders NOTHING here, and `App` redirects
                     * it. The alternative — a surface frame with an empty body — is the one
                     * state a person cannot recover from without knowing a shortcut, and it is
                     * indistinguishable from a load that failed.
                     */}
                    {canServe && parsed.surface === 'dashboard' && starting && !ownContacts ? firstSteps : null}
                    {addPreview && !scoped ? <AddWorkspacePreview preview={addPreview} busy={addBusy === true || Boolean(tynnPlanning)} onRetry={onRetryAdd} onConfirm={(p) => onConfirmAdd?.(p)} onConfirmGit={(u, p) => onConfirmAddGit?.(u, p)} onConfirmTynn={(p, id) => onConfirmAddTynn?.(p, id)} onCancel={() => onCancelAdd?.()} /> : null}
                    {addFromGit && !addPreview && !scoped ? <AddFromGitForm busy={addBusy === true} onPreview={(u) => onPreviewFromGit?.(u)} onCancel={() => onCancelAddGit?.()} repos={gitRepos} onReloadRepos={onReloadGitRepos} onGithub={onGitGithub} /> : null}
                    {tynnPick !== undefined && !addPreview && !scoped ? <TynnProjectPicker state={tynnPick} planning={tynnPlanning} onPick={(id) => onPickTynnProject?.(id)} onOpen={(workspaceId) => { onCancelTynnPick?.(); onNavigate(`genie://workspace/${workspaceId}`); }} onCancel={() => onCancelTynnPick?.()} /> : null}
                    {/*
                     * ONE first-run invitation. With no workspaces the Onboarding above IS the first run (§6.9's two
                     * steps); the Dashboard's own invitation would stack a second one under it — measured on the
                     * board audit. The skeleton (`workspaces === null`) still belongs to the Dashboard.
                     */}
                    {canServe && parsed.surface === 'dashboard' && ((snapshot.workspaces === null && !listProblem) || (starting && ownContacts !== undefined) || (snapshot.workspaces?.length ?? 0) > 0 || !!snapshot.hibernatedWorkspaces?.length) ? (
                        <ErrorBoundary surface="Dashboard">
                        <Dashboard
                            pulsing={pulsingWorkspaces}
                            rowEmoji={rowEmoji}
                            accounts={accounts}
                            onSwitchAccount={onSwitchAccount}
                            mailSignals={mailSignals}
                            rows={snapshot.agents}
                            // Genie's own row, its group first (the design mockup).
                            genie={snapshot.osAgent ?? null}
                            workspaces={snapshot.workspaces}
                            hasHibernatedWorkspaces={!!snapshot.hibernatedWorkspaces?.length}
                            // A row click opens that agent's CHAT beside the Dashboard, which stays (genie#1209) — EVERY row,
                            // a waiting one too (the owner, 2026-10-28: "Dashboard should stay active while the chat changes
                            // to that agent chat"). A pending question no longer sends the click to the Deck: Genie 1 never let
                            // one redirect an agent click, and the question is answered on the Deck, its toast or the chat.
                            // The agent's page is the row tray's Open agent.
                            onOpenAgent={onChatAgent}
                            onAddAgent={onAddAgent}
                            onAddWorkspace={onAddWorkspace}
                            onAddWorkspaceFromGit={onAddWorkspaceFromGit}
                            onAddWorkspaceFromTynn={onAddWorkspaceFromTynn}
                            // The row tray's doors (Open agent / Terminal / Files).
                            onNavigate={onNavigate}
                            onOpenWorkspace={(id) => onNavigate(`genie://workspace/${id}`)}
                            // The windows column (Tynn #706): new windows, never a navigation; a share window offers its own workspace only.
                            // Open window → Terminal (Tynn #706, #851): a SHELL in the row's workspace, the
                            // workspace header's opener — not a second Genie window on an empty Terminals view (the owner's screenshot).
                            onOpenTerminalWindow={onOpenScratchTerminal && !readOnly ? onOpenScratchTerminal : undefined}
                            onOpenFilesWindow={onPopOutFiles}
                            scopeWorkspaceId={scoped?.workspaceId}
                            faults={workspaceFaults}
                            // The fix: the host's picker and the manifest write; without a bridge for it, the registry's page.
                            onLocateRepo={readOnly ? undefined : onLocateRepo ?? ((id) => onNavigate(`genie://workspace/${id}`))}
                            onLocateFolder={onLocateFolder}
                            // The board's fix buttons act (`fixRoute`): two verbs Genie performs, else the agent's page.
                            onFix={readOnly ? undefined : (fix) => (fix.kind === 'restart' ? onRestartAgent?.(fix.agentId) : fix.kind === 'fresh' ? onFixStart?.(fix.agentId, 'new-conversation') : onTakeOver?.(fix.agentId))}
                            onStopAgent={readOnly ? undefined : onStopAgent}
                            onStartAgent={readOnly ? undefined : onStartAgent}
                            onOpenAgentPage={onOpenAgent}
                            takingOver={new Set(takeOvers.filter((t) => t.refused === null).map((t) => t.agentId))}
                            onChat={() => onNavigate(formatRoute({ ...parsed, chat: 'genie' }))}
                            contacts={ownContacts}
                            firstRun={starting ? firstSteps : undefined}
                            // WHAT WAITS ON YOU (Tynn #730): the Deck merged into this board - badges on each agent's row, items under it.
                            waiting={{
                                items: withLeft ?? NO_DECK_ITEMS,
                                signals: { ...snapshot.signals, update: updateState },
                                answering: answeringApproval,
                                toastIds,
                                focusItemId: parsed.item ?? null,
                                onAnswer: (item, optionId, note) => onAnswerDeckItem(item, optionId, note),
                                onTrustWorkspace: (workspaceId) => trustFromCard(workspaceId)?.() ?? Promise.resolve({ ok: false, reason: 'Genie does not have that workspace here.' }),
                                onAnswerForm: onAnswerDeckForm,
                                onTell: tellAgent,
                                formRefusal: deckRefusal ?? deckFormRefusal ?? null,
                                gone: deckGone,
                                refusedAnswer,
                                // Dismiss without an answer - one (with the notes written in its form), every stale one shown, or
                                // every question older than a day; the agents are told (main).
                                onDismiss: dismissQuestion,
                                onDismissStale: (ids) => deckAct('deck:stale', { kind: 'deck.dismissStale', ids }),
                                // Every old question of the workstation: not a one-workspace link's to dismiss.
                                onDismissOlder: scoped ? undefined : (olderThanMs) => deckAct('deck:older', { kind: 'deck.dismissOlder', olderThanMs }),
                                onOpenItem: openItem,
                                onSignalAction: updateStep,
                            }}
                        />
                        </ErrorBoundary>
                    ) : null}

                    {/* THE INBOX IS GENIE MAIL (Tynn #1135), and a page (Tynn #1258): what the hosted Mailpit caught, read through the host. */}
                    {canServe && parsed.surface === 'mail' && readOnly ? <div data-surface="mail" className="flex h-full items-center justify-center"><OnlyLookLine /></div> : null}
                    {canServe && parsed.surface === 'mail' && featureAsk ? (
                        <ErrorBoundary surface="Inbox" resetKeys={[parsed.message]}>
                            <GenieMailPage
                                at={mailAt}
                                changed={features.mail?.changed ?? 0}
                                openId={parsed.message}
                                onOpen={(id) => onNavigate(mailRoute(id))}
                                list={(show) => featureAsk({ kind: 'mail.list', show }).then((d) => d.mail?.list ?? { items: [], total: 0, problem: 'Genie Mail is not running here.' })}
                                read={(id) => featureAsk({ kind: 'mail.read', id }).then((d) => { if (!d.mail?.message) throw new Error('Genie Mail did not answer with that message'); return d.mail.message; })}
                                pictures={(id, urls) => featureAsk({ kind: 'mail.pictures', id, urls }).then((d) => { if (d.mail?.pictures?.id !== id) throw new Error('Genie Mail did not answer with its pictures'); return d.mail.pictures.pictures; })}
                                source={(id) => featureAsk({ kind: 'mail.source', id }).then((d) => { if (d.mail?.source?.id !== id) throw new Error('Genie Mail did not answer with its source'); return d.mail.source; })}
                                file={(id, part, from) => featureAsk({ kind: 'mail.file', id, part, from }).then((d) => { if (d.mail?.file?.id !== id || d.mail.file.part !== part) throw new Error('Genie Mail did not answer with that file'); return d.mail.file; })}
                                whose={() => featureAsk({ kind: 'mail.whose' }).then((d) => { if (!d.mail?.whose) throw new Error('Genie Mail did not say what it has'); return d.mail.whose; })}
                                remove={(ids, show) => featureAsk({ kind: 'mail.delete', ids, show }).then(mailCame)}
                                readAll={(show) => featureAsk({ kind: 'mail.readAll', show }).then(mailCame)}
                                keep={(value) => featureAsk({ kind: 'settings.set', key: MAIL_KEPT_KEY, value }).then(() => {})}
                                setup={features.mail?.setup ?? null}
                                onSetup={(setup) => pressMailSetup(setup, featureAsk, onNavigate)}
                            />
                        </ErrorBoundary>
                    ) : null}
                    {canServe && parsed.surface === 'knowledge' ? <ErrorBoundary surface="Knowledge"><KnowledgeSurface data={features} onAction={onFeature} onNavigate={onNavigate} workspaces={snapshot.workspaces ?? []} /></ErrorBoundary> : null}
                    {canServe && parsed.surface === 'flows' ? <ErrorBoundary surface="Flows"><FlowsSurface data={features} onAction={onFeature} onNavigate={onNavigate} workspaces={snapshot.workspaces ?? []} /></ErrorBoundary> : null}
                    {canServe && parsed.surface === 'hosting' ? <ErrorBoundary surface="Hosting" resetKeys={[parsed.tab]}><HostingSurface guest={siteGuest} tab={parsed.tab} commandRun={parsed.commandRun} data={features} onAction={onFeature} onNavigate={onNavigate} workspaces={snapshot.workspaces ?? []} adding={features.hosting?.adding ? { kind: 'site', ...features.hosting.adding } : features.services?.adding ? { kind: 'service', ...features.services.adding } : undefined} onCloseForm={() => onFeature({ kind: features.hosting?.adding ? 'hosting.cancelForm' : 'services.cancelForm' })} /></ErrorBoundary> : null}
                    {canServe && parsed.surface === 'councils' ? <ErrorBoundary surface="Councils" resetKeys={[parsed.council, parsed.ref]}><CouncilsSurface bridge={councils} council={parsed.council} proposal={parsed.ref} onNavigate={onNavigate} onAsk={readOnly ? undefined : askForCouncil} waiting={councilWaiting} onAnswerWaiting={readOnly ? undefined : (item, optionId, note) => onAnswerDeckItem(item, optionId, note)} refusedAnswer={refusedAnswer} /></ErrorBoundary> : null}
                    {/* A link that names no workspace, before they are read (Tynn #1290): the window opens the tab once they are. */}
                    {parsed.surface === 'compliance' && !listProblem ? <div className="px-7 py-5"><Reading /></div> : null}
                    {canServe && parsed.surface === 'settings' ? <ErrorBoundary surface="Settings" resetKeys={[parsed.section]}><SettingsSurface tynnOwnersOnly={tynnClosed !== null} data={features} onAction={onFeature} onNavigate={onNavigate} section={parsed.section} tool={parsed.tool} providers={providerStatuses(features, snapshot.agents, onProviderLogin)} workspaces={snapshot.workspaces ?? []} remoteConnect={remoteConnect} update={{ state: updaterSays, onCheck: () => updates.check(), ...(onTynn ? { onTynn } : {}) }} marketplace={marketplace} access={access} accountsSettings={{ snapshot: accounts, onSwitch: onSwitchAccount, onAct: onAccountsAct, onKeepKey: onKeepAccountKey, replaceKeyOf, onReplaceShown: () => setReplaceKeyOf(null), showFailureOf, onFailureShown }} /></ErrorBoundary> : null}
                    {canServe && parsed.surface === 'browser' ? <ErrorBoundary surface="Browser"><BrowserSurface data={features} onAction={onFeature} onNavigate={onNavigate} onBrowserBounds={onBrowserBounds} /></ErrorBoundary> : null}


                    {canServe && parsed.surface === 'agent' && agentDetail ? (
                        // AN AGENT OPENS INSIDE ITS WORKSPACE (Tynn #805; the owner's choice, as in Genie 1): its page's bar IS its
                        // workspace's strip — Dashboard, every agent of the workspace, your tabs, +, Settings — one click from each.
                        <div data-agent-in-workspace={agentWorkspace?.id ?? ''} className="flex h-full min-h-0 flex-col">
                            <ErrorBoundary surface="Agent view" resetKeys={[parsed.agentId]}>
                            <AgentTabsProvider agents={agentWorkspace ? agentTabsOf(snapshot.agents, agentWorkspace.id) : []}>
                            <AgentView
                                // ITS WORKSPACE'S STRIP IS ITS BAR (TopBar.tsx; the owner on beta.64: one bar for every view): the agent puts
                                // its state, its own views and its actions at the strip's right end; nothing is drawn above or below it.
                                strip={agentWorkspace ? {
                                    designed: parseTabs(typeof workspaceOps?.settings?.values?.['workspace_tabs'] === 'string' ? (workspaceOps.settings.values['workspace_tabs'] as string) : '{"tabs":[]}'),
                                    onShare: scoped || readOnly ? undefined : workspaceOps?.onShare,
                                    color: agentWorkspace.color ?? null,
                                    canDesign: !readOnly && Boolean(workspaceOps?.settings && workspaceOps.settings.values !== null),
                                    hasSettings: Boolean(workspaceOps?.settings || workspaceOps?.governs || workspaceOps?.repos),
                                    artboardWaiting: agentArtboardWaiting,
                                    github: features.issueWatch?.[agentWorkspace.id]?.linked === true,
                                    // The same strip as the workspace's own views (Tynn #545): the Tynn tab is there whatever is selected.
                                    tynn: features.issueWatch?.[agentWorkspace.id]?.linked === true && tynnBoard !== undefined,
                                    // Storage too, as on the workspace's own views (Tynn #697): one strip whatever is selected.
                                    storage: Boolean(features.storage),
                                    onView: (v) => onNavigate(workspaceViewRoute(agentWorkspace.id, v)),
                                    onAdd: () => {
                                        const raw = workspaceOps?.settings?.values?.['workspace_tabs'];
                                        const made = addTab(parseTabs(typeof raw === 'string' ? raw : '{"tabs":[]}'));
                                        workspaceOps?.settings?.onSet('workspace_tabs', serializeTabs(made.state));
                                        onNavigate(workspaceViewRoute(agentWorkspace.id, `tab:${made.id}`));
                                    },
                                    onOpenAgent,
                                    // The Active Plan column's toggle, at the strip's right end — only where the column exists.
                                    ...(agentDetail.agent.fidelity !== 'observed' ? { onPlanToggle: () => setPlanColumn(!planOpen) } : {}),
                                } : undefined}
                                chatRefs={chatRefs}
                                planOpen={planOpen}
                                onPlanCollapse={() => setPlanColumn(false)}
                                onDiscussStep={readOnly ? undefined : (step) => discussStep(agentDetail.agent.id, step)}
                                agent={agentDetail.agent}
                                session={pageSession}
                                startRefusal={agentDetail.refusal}
                                startHeld={agentDetail.refusalHeld === true}
                                heldRetry={mcpRetryOf(features.integrations?.mcp.problem, readOnly ? undefined : onFeature)}
                                coming={comingOf(snapshot, agentDetail.agent.id)}
                                waiting={snapshot.agents.find((a) => a.id === agentDetail.agent.id)?.waiting}
                                providerSignedOut={agentDetail.providerSignedOut === true}
                                tynnKey={agentDetail.tynnKey}
                                tynnSync={agentDetail.tynnSync}
                                rows={agentDetail.rows}
                                tab={parsed.tab}
                                lanes={parseLanes(parsed.lane)}
                                readCommits={readCommits}
                                loadToolOutput={loadToolOutput}
                                at={parsed.at}
                                helper={parsed.helper ?? null}
                                settingsSection={parsed.section}
                                layout={parsed.layout}
                                selectedId={selectedRowId}
                                turns={agentDetail.turns}
                                cost={agentDetail.cost}
                                onNavigate={onNavigate}
                                onSelect={onSelectRow}
                                chatSubject={parsed.chat}
                                // The chat holds the side for good: when it is this agent's, the bar's Chat would open what is open.
                                chatInView={chatThread?.agentId === agentDetail.agent.id}
                                chatShown={chatThread?.agentId === agentDetail.agent.id && chatPlace !== 'folded'}
                                onLanes={(next) => {
                                    const value = formatLanes(next);
                                    const base = `genie://agent/${agentDetail.agent.id}?tab=${parsed.tab}`;
                                    onNavigate(value === null ? base : `${base}&lane=${value}`);
                                }}
                                range={parsed.range}
                                onRange={(next) => onNavigate(formatRoute({ ...parsed, range: next }))}
                                // Take over is the host owner's (main/remote-host.ts), never a shared workspace's.
                                onTakeOver={scoped ? undefined : onTakeOver}
                                takingOver={takeOvers.some((t) => t.agentId === agentDetail.agent.id && t.refused === null)}
                                // A and D follow the chat: while another agent's request stands there, they answer that one alone.
                                approvalKeys={chatApproval === null || chatThread?.agentId === agentDetail.agent.id}
                                approvalInToast={inToast(agentDetail.agent.id)}
                                answeringApproval={answeringFor(answeringApproval, agentDetail.agent.id, pageSession?.pendingApproval ?? null)}
                                approvalRefusal={refusalFor(approvalRefusal, agentDetail.agent.id, pageSession?.pendingApproval ?? null)}
                                onAnswerApproval={readOnly ? undefined : (optionId, note) => onAnswerApproval(agentDetail.agent.id, optionId, note, pageSession?.pendingApproval ?? null)}
                                onTrustWorkspace={scoped || readOnly ? undefined : trustFromCard(agentDetail.agent.workspaceId ?? null)}
                                // Its settings are read, and drawn off, by one that may only look (Tynn #1265).
                                // An entry Genie switched off in the workspace's file is put back with full control only, here as in the chat (Tynn #1246).
                                ops={agentDetail.agent.fidelity !== 'declared' ? undefined : (scoped || readOnly) && agentOps ? { ...agentOps, onPutBackEntry: undefined } : agentOps}
                                files={files}
                                workspace={workspaceFor(snapshot.agents.find((a) => a.id === agentDetail.agent.id)?.workspaceId ?? '') ?? undefined}
                                takeOver={agentDetail.takeOver ?? null}
                                log={agentDetail.log ?? []}
                                // A read-only share acts on nothing; a provider's login and an account retry are the host's own.
                                onStop={readOnly ? undefined : onStopAgent}
                                onCancelTurn={readOnly ? undefined : onCancelTurn}
                                onStopToolCall={readOnly ? undefined : onStopToolCall}
                                onResumeLimit={readOnly ? undefined : onResumeLimit}
                                onProviderLogin={scoped ? undefined : onProviderLogin}
                                onReplaceKey={onReplaceKey}
                                onFixStart={onFixStart} programsAtWork={toolsAtWork(features.toolchain)} startInstead={startInstead(agentDetail.session?.failure?.start)}
                                onAccountRetry={scoped ? undefined : onAccountRetry}
                                onSaveChat={scoped || readOnly ? undefined : onSaveChat}
                                onMoveNow={scoped ? undefined : onMoveNow}
                                onStart={readOnly ? undefined : onStartAgent}
                                terminals={shownTerminals}
                                terminalsReadOnly={readOnly}
                            />
                            </AgentTabsProvider>
                            </ErrorBoundary>
                            {agentProblem || agentDetail.rowsPending === true || agentDetail.rowsKept === true ? <AgentReadLine key={`${parsed.agentId}:${agentProblem ? 'problem' : 'reading'}`} name={agentDetail.agent.name} problem={agentProblem} /> : null}
                        </div>
                    ) : null}

                    {/*
                     * The Workspace surface — §4.6, terminals for shells and builds. Looked up
                     * from the snapshot's workspace list; an unknown id gets the same honest
                     * not-found as an unknown agent, below, rather than a blank body.
                     */}
                    {canServe && parsed.surface === 'workspace' && workspaceFor(parsed.workspaceId) ? (
                        <ErrorBoundary surface="Workspace" resetKeys={[parsed.workspaceId]}>
                        <Workspace
                            key={parsed.workspaceId}
                            missing={workspaceFaults?.[parsed.workspaceId]?.kind === 'folder' ? (scoped || readOnly || !onLocateFolder ? {} : { onLocate: (theirs) => onLocateFolder(parsed.workspaceId, theirs) }) : null}
                            trustStep={features.trust?.find((row) => row.workspaceId === parsed.workspaceId) ?? null}
                            withheld={features.leavingOut?.find((l) => l.workspaceId === parsed.workspaceId)?.what}
                            gitRuns={features.leavingOut?.find((l) => l.workspaceId === parsed.workspaceId)?.runs}
                            onTrust={scoped || readOnly ? undefined : () => Promise.resolve(onFeature({ kind: 'workspace.trust', workspaceId: parsed.workspaceId, workspacePath: workspaceFor(parsed.workspaceId)!.path }))}
                            // Offered once the trust steps are known (so a workspace not read yet is not offered an Untrust).
                            onUntrust={features.trust && !scoped && !readOnly ? () => Promise.resolve(onFeature({ kind: 'workspace.untrust', workspaceId: parsed.workspaceId })) : undefined}
                            // Settings → Hosting opens the same modals as the row's indicators.
                            onOpenRuntime={(kind) => setRuntimeModal({ kind, workspaceId: parsed.workspaceId })}
                            sitesOnly={scoped !== null}
                            workspace={workspaceFor(parsed.workspaceId)!}
                            terminals={shownTerminals}
                            readOnly={readOnly}
                            deployment={<KeptPlace id={`${DEPLOYMENT_OF}${parsed.workspaceId}`} />}
                            compliance={<KeptPlace id={parsed.workspaceId} />}
                            files={files}
                            {...(onOpenScratchTerminal && !readOnly ? { onOpenScratchTerminal: () => onOpenScratchTerminal(parsed.workspaceId) } : {})}
                            sitePanels={sitePanels}
                            onOpenSiteInYourBrowser={onOpenSiteInYourBrowser}
                            yoursOf={(host) => pressOfFeature(openYours(features.hosting?.sites ?? [], host))}
                            feeds={activityFeeds}
                            onStartAgent={readOnly ? undefined : onStartAgent}
                            panel={parsed.panel}
                            view={parsed.view}
                            artboardItem={parsed.artboardItem ?? null}
                            terminalAsked={terminalAsked?.workspaceId === parsed.workspaceId ? terminalAsked.id : null}
                            onAnswerTerminal={(item, optionId) => onAnswerDeckItem(item, optionId)}
                            answerRefusal={deckRefusal ?? deckFormRefusal ?? null}
                            onTerminalShown={onTerminalShown}
                            issueWatch={features.issueWatch?.[parsed.workspaceId] ?? null}
                            tynnBoard={tynnBoard}
                            tynnClosed={tynnClosed}
                            tabsRead={features.settings.values !== null}
                            shared={scoped !== null && Boolean(remote)}
                            tynnUpdates={tynnUpdates}
                            tynnIssues={tynnIssues}
                            onRefreshIssueWatch={readOnly || tynnClosed !== null ? undefined : () => onFeature({ kind: 'issueWatch.refresh', workspaceId: parsed.workspaceId })}
                            {...(features.storage ? { storage: features.storage[parsed.workspaceId] ?? null, onStorageAction: onFeature } : {})}
                            onSetIssueWatchRepo={readOnly || tynnClosed !== null ? undefined : (owner, repo, change) => onFeature({ kind: 'issueWatch.setRepo', workspaceId: parsed.workspaceId, owner, repo, ...change })}
                            rows={snapshot.agents}
                            // The workspace dashboard's "waiting on you" (q_09d1f4a0): a row opens its item on the Dashboard, on its agent's row.
                            deckItems={snapshot.deckItems ?? NO_DECK_ITEMS}
                            questions={pageQuestions.length === 0 ? undefined : {
                                ids: new Set(pageQuestions.map((item) => item.id)),
                                rows: pageQuestions.map((item) => (
                                    <DeckRow key={item.id} item={item} answering={answeringApproval} onAnswer={(it, optionId, note) => onAnswerDeckItem(it, optionId, note)} onOpenItem={openItem} onAnswerForm={onAnswerDeckForm}
                                        formRefusal={deckRefusal ?? deckFormRefusal ?? null} refusedAnswer={refusedAnswer} focusId={null} focusRef={noticeFocus} now={Date.now()} onDismiss={dismissQuestion} />
                                )),
                            }}
                            onOpenDeckItem={scoped ? undefined : (id) => onNavigate(`genie://dashboard?item=${encodeURIComponent(id)}`)}
                            onOpenAgent={onOpenAgent}
                            agentTabs={agentTabsOf(snapshot.agents, parsed.workspaceId)}
                            onAddAgent={readOnly ? undefined : () => onAddAgent?.(parsed.workspaceId)}
                            {...(readOnly || !onSaveToRepo ? {} : { onSaveToRepo: () => onSaveToRepo(parsed.workspaceId) })}
                            {...(readOnly || !cloneOffers || cloneOffers.workspaceId !== parsed.workspaceId ? {} : { offers: { count: cloneOffers.count, onOpen: cloneOffers.onOpen } })}
                            // Another tab leaves the Files tab (beta.35 #41) — unless the files are popped out into their own window.
                            onViewChange={(view) => onNavigate(formatRoute({ ...parsed, view, ...(parsed.detached ? {} : { panel: null, file: null, line: null, filter: null }) }))}
                            onTogglePanel={() => onNavigate(formatRoute({ ...parsed, panel: parsed.panel === 'files' ? null : 'files' }))}
                            filesFile={parsed.file}
                            filesLine={parsed.line}
                            filesLineAsked={pageAsked}
                            filesFilter={parsed.filter}
                            onFilesRoute={(file, filter) => onNavigate(filesRoute(parsed, file, filter))}
                            onOpenFile={(path, line) => onNavigate(openFileRoute(parsed.workspaceId, path, line))}
                            // The chat holds the side for good: a workspace's file panel shows inline (or pops out), never pinned.
                            filesPinned={false}
                            filesPopped={filesPopped.includes(parsed.workspaceId)}
                            filesWaiting={filesWaiting.find((w) => w.workspaceId === parsed.workspaceId)?.paths}
                            onPopOutFiles={onPopOutFiles ? () => onPopOutFiles(parsed.workspaceId) : undefined}
                            onBringBackFiles={() => onBringBackFiles?.(parsed.workspaceId)}
                            onPauseAgent={readOnly ? undefined : onPauseAgent}
                            onResumeAgent={readOnly ? undefined : onResumeAgent}
                            pluginPanels={features.plugins?.panels ?? []}
                            pluginEntries={features.plugins?.entries ?? []}
                            ops={(scoped || readOnly) && workspaceOps ? { ...workspaceOps, onShare: undefined } : workspaceOps}
                        />
                        </ErrorBoundary>
                    ) : null}
                    {canServe && asleepHere ? (
                        <HibernatedWorkspace id={asleepHere.id} name={asleepHere.name} said={hibernateSaid}
                            // A guest of one workspace may not wake it (the host refuses), and has no Dashboard.
                            onWake={scoped || !onWakeWorkspace ? undefined : () => onWakeWorkspace(asleepHere.id)}
                            onDashboard={scoped ? undefined : () => onNavigate('genie://dashboard')} />
                    ) : null}
                    {canServe && parsed.surface === 'workspace' && snapshot.workspaces !== null && !workspaceFor(parsed.workspaceId) && !asleepHere ? (
                        <div data-surface="workspace-unknown" className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-[var(--fg-3)]">
                            <p>
                                No workspace is registered as{' '}
                                <span className="font-mono text-[var(--fg-2)]">{parsed.workspaceId}</span>.
                            </p>
                            <Button
                                size="xs"
                                type="button"
                                data-nav="genie://dashboard"
                                onClick={() => onNavigate('genie://dashboard')}
                                className="rounded-md border border-[var(--border-1)] px-2.5 py-1 text-xs hover:bg-[var(--bg-2)]"
                            >
                                Back to the Dashboard
                            </Button>
                        </div>
                    ) : null}

                    {/*
                     * An agent id that is not registered. **Only once the lookup has actually
                     * happened** — `agentDetail === null` is both "not found" and "not asked
                     * yet", and rendering a not-found during the load would flash an error on
                     * every navigation to a perfectly good agent.
                     *
                     * It says what is wrong and offers the way back. A blank body under a
                     * stale address is the one state a person cannot recover from without
                     * knowing a shortcut.
                     */}
                    {/* STILL READ, OR NOT READABLE (Tynn #1260): never a blank page. */}
                    {canServe && parsed.surface === 'agent' && !agentResolved && !agentDetail ? (
                        <div data-surface="agent-reading" className="flex h-full flex-col items-center justify-center">
                            <AgentReadState key={parsed.agentId} name={snapshot.agents.find((a) => a.id === parsed.agentId)?.name ?? 'This agent'} problem={agentProblem} />
                        </div>
                    ) : null}
                    {canServe && parsed.surface === 'agent' && agentResolved && !agentDetail ? (
                        <div data-surface="agent-unknown" className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-[var(--fg-3)]">
                            <p>
                                No agent is registered as{' '}
                                <span className="font-mono text-[var(--fg-2)]">{parsed.agentId}</span>.
                            </p>
                            <Button
                                size="xs"
                                type="button"
                                data-nav="genie://dashboard"
                                onClick={() => onNavigate('genie://dashboard')}
                                className="rounded-md border border-[var(--border-1)] px-2.5 py-1 text-xs hover:bg-[var(--bg-2)]"
                            >
                                Back to the Dashboard
                            </Button>
                        </div>
                    ) : null}
                </main>
                </KeptTabs>
                </OnPageContext.Provider>
                </PageFootContext.Provider>
                <ToastColumn leaveRoom={parsed.surface === 'councils' || parsed.surface === 'mail' || toasts.view.total > 0} room={toastRoom}>
                {scoped ? null : <ErrorBoundary surface="Approvals">
                <ApprovalToastStack
                    kept={keptWords.current}
                    view={toasts.view}
                    onAnswer={(item, optionId, note) => onAnswerDeckItem(item, optionId, note)}
                    refusedAnswer={refusedAnswer}
                    answering={answeringApproval}
                    onExpand={toasts.expand}
                    onOpenAgent={openItem}
                    workspaces={snapshot.workspaces}
                    agents={snapshot.agents}
                    onTrustWorkspace={(workspaceId) => trustFromCard(workspaceId)?.() ?? Promise.resolve({ ok: false, reason: 'Genie does not have that workspace here.' })}
                />
                </ErrorBoundary>}
                {scoped ? null : <ErrorBoundary surface="Notices">
                <NoticeToastStack
                    view={notices.view}
                    onExpand={notices.expand}
                    row={{
                        answering: answeringApproval, onAnswer: (item, optionId, note) => onAnswerDeckItem(item, optionId, note), onOpenItem: openItem,
                        onAnswerForm: onAnswerDeckForm, formRefusal: deckRefusal ?? deckFormRefusal ?? null,
                        // The door `genie://deck?item=<id>` marks the item it names wherever it is: a notice is in its toast now.
                        focusId: parsed.surface === 'dashboard' ? parsed.item ?? null : null, focusRef: noticeFocus, now: Date.now(),
                        onDismiss: dismissQuestion,
                        onTrustWorkspace: (workspaceId) => trustFromCard(workspaceId)?.() ?? Promise.resolve({ ok: false, reason: 'Genie does not have that workspace here.' }),
                    }}
                />
                </ErrorBoundary>}
                {cardAlerts && onDismissAlert ? <AlertToasts toasts={cardAlerts} onDismiss={onDismissAlert} /> : null}
                </ToastColumn>
                </div>
                {/* The foot of the page: a refusal is said here, under what scrolls and under the toasts (PageRefusal.tsx). */}
                <div ref={setFoot} data-page-foot="" className="shrink-0" />
                </div>

                {/*
                 * THE AGENTINBOX FLYOUT (beta.33 item 19): over the content row, under the title bar — whose inbox icon stays
                 * reachable to close it — like Genie 1's, which slid in below its title bar over a scrim.
                 */}
                {featureAsk && !scoped ? (
                    <ErrorBoundary surface="AgentInbox" resetKeys={[parsed.inbox ?? null]}>
                    <InboxFlyout
                        value={inboxOpen ? parsed.inbox ?? '' : null}
                        inbox={features.inbox}
                        pickFiles={pickFiles}
                        onLater={onLater}
                        loadThread={(req) => featureAsk({ kind: 'inbox.thread', ...req }).then((d) => d.inbox?.thread ?? null)}
                        searchThread={(key, query) => featureAsk({ kind: 'inbox.search', key, query }).then((d) => d.inbox?.search ?? null)}
                        loadQuestion={(questionId) => featureAsk({ kind: 'inbox.question', questionId }).then((d) => d.inbox?.question ?? null)}
                        send={(to, text, files) => featureAsk({ kind: 'inbox.send', to, text, ...(files.length > 0 ? { attachments: files } : {}) }).then(() => undefined)}
                        attachment={(attachmentId) => featureAsk({ kind: 'inbox.attachment', attachmentId }).then((d) => d.inbox?.servedAttachment ?? null)}
                        markAllRead={() => onFeature({ kind: 'inbox.markAllRead' })}
                        deleteThread={(key) => onFeature({ kind: 'inbox.deleteThread', key })}
                        onNavigate={openInbox}
                    />
                    </ErrorBoundary>
                ) : null}

                {/* THE CHAT, always: a column of this row, after the page. In a narrow window the column is a strip that says what
                    waits in it, and the chat, still the same one, opens over the page (Tynn #1306). */}
                <div data-dock-frame="chat" className="flex min-h-0 shrink-0" style={{ width: chatPlace === 'docked' ? chatDockDrawn : CHAT_FOLDED }}>
                    {chatPlace === 'docked' ? null : (
                        <ChatStrip
                            name={chatThread?.name ?? 'genie'}
                            approvals={chatApproval && !readOnly ? 1 : 0}
                            waits={chatThread !== null && !readOnly && Boolean(chatRefusal || chatSession?.notSaved || chatSession?.accountPaused || chatSession?.keyRefused || (chatSession?.signedOut && !chatSession.failure?.start))}
                            unread={chatThread?.unread ?? 0}
                            working={chatSession?.running === true && chatSession.turnState === 'working' && !chatApproval}
                            hidden={chatPlace === 'over'}
                            onOpen={() => openFolded('chat')}
                        />
                    )}
                    <ErrorBoundary surface="Chat" resetKeys={[chatThread?.agentId ?? null]}>
                    <ShownContext.Provider value={chatPlace !== 'folded'}>
                    <ChatFlyout
                        // Mid-turn: a message typed now waits out the undo window first (Tynn #745).
                        busy={chatSession?.running === true && chatSession.turnState === 'working'}
                        agentRunning={chatSession?.running === true}
                        startRefusal={chatRefusal}
                        onChooseProviderProgram={onChooseProviderProgram}
                        thread={chatThread}
                        drafts={chatDrafts}
                        onTyping={onTyping}
                        peerTyping={peerTyping ? { label: peerTyping.label ?? remote?.host ?? 'This machine', text: peerTyping.text } : null}
                        insert={chatInsert}
                        onInserted={onInserted}
                        onOpenDeployment={chatThread && deployment ? (placeId) => { const of = snapshot.agents.find((a) => a.id === chatThread.agentId)?.workspaceId; if (of) openDeployment(of, placeId); } : undefined}
                        onWindowLines={onChatWindowLines}
                        onRetryEarlier={onChatRetryEarlier}
                        readProblem={chatProblem}
                        dockWidth={chatDockDrawn}
                        dockKeep={chatKeeps}
                        place={chatPlace}
                        onInUse={takeInUse}
                        onClose={chatPlace === 'over' ? closeFolded : undefined}
                        onDockWidth={setChatDockWidth}
                        contextUsage={chatThread ? composerMeter(chatSession) : null}
                        approval={readOnly ? null : chatApproval}
                        approvalInToast={chatThread ? inToast(chatThread.agentId) : false}
                        commands={chatSession?.extensions?.commands ?? null}
                        answeringApproval={chatThread ? answeringFor(answeringApproval, chatThread.agentId, chatApproval) : null}
                        approvalRefusal={chatThread ? refusalFor(approvalRefusal, chatThread.agentId, chatApproval) : null}
                        onAnswerApproval={(optionId, note) => { if (chatThread) onAnswerApproval(chatThread.agentId, optionId, note, chatApproval); }}
                        onTrustWorkspace={scoped || readOnly ? undefined : trustFromCard(chatWorkspaceId)}
                        scope={scope}
                        // The chat the message was TYPED in (genie#1261): each chat keeps its own composer.
                        sends={chatSends}
                        onSend={(text, attachments, agentId, sendId, machine) => (scope.kind !== 'blocked' ? onSend(agentId || chatThread?.agentId || '', text, attachments, sendId, machine) : Promise.resolve<ChatSendOutcome>({ kind: 'failed', reason: scope.reason }))}
                        // A file the chat names opens in ITS agent's workspace, the tree revealed (core/chat-file-links.ts).
                        {...(chatWorkspaceId ? { onOpenFile: (path: string, line: number | null) => onNavigate(openFileRoute(chatWorkspaceId, path, line)) } : {})}
                        // An agent or workspace pill opens it — on the person's click only (genie#1263, genie#1265).
                        refs={chatRefs}
                        onOpenAgent={onOpenAgent}
                        onOpenWorkspace={(workspaceId: string) => onNavigate(`genie://workspace/${encodeURIComponent(workspaceId)}`)}
                        // What its helpers are doing (Tynn #1426); one opens on its own report and steps in the Agent view.
                        helpers={chatSession?.helpers}
                        onOpenHelper={(agentId, helperId) => onNavigate(helperRoute(agentId, helperId))}
                        // A piece of mail the chat shows opens the AgentInbox, this chat kept beside it (beta.33 item 18).
                        {...(featureAsk && !scoped ? { onOpenMail: (messageId: string) => openInbox(messageId) } : {})}
                        onRestartAndSend={onRestartAndSend}
                        onDiscardDraft={onDiscardDraft}
                        onResolveQueued={readOnly ? undefined : onResolveQueued}
                        turnStopping={chatSession?.stopAsked}
                        turnName={turnNamed(chatSession)}
                        onStopTurn={chatTurnStop && chatThread && !readOnly ? () => onCancelTurn?.(chatThread.agentId, 'stop') : undefined}
                        // Interrupt and send (item 21): the same cancel, but an INTERRUPT: what waits is already with the provider and runs next,
                        // so the agent is not held for the person to type again, and Genie's notices still reach it (Tynn #672 part 3).
                        onInterruptAndSend={chatTurnStop && chatThread && !readOnly ? () => onCancelTurn?.(chatThread.agentId, 'interrupt') : undefined}
                        loadAttachment={loadAttachment}
                        onResumeLimit={chatThread && onResumeLimit && !readOnly && chatSession?.limit && chatSession.limit.state !== 'open' ? () => onResumeLimit(chatThread.agentId) : undefined}
                        onProviderLogin={chatThread && onProviderLogin && !scoped && chatSession?.signedOut && !chatSession.failure?.start ? { provider: snapshot.agents.find((a) => a.id === chatThread.agentId)?.provider ?? '', run: () => onProviderLogin(chatThread.agentId) } : undefined}
                        onReplaceKey={chatThread && onReplaceKey && chatSession?.keyRefused ? { account: chatSession.keyRefused, run: onReplaceKey } : undefined}
                        onFixStart={onFixStart} programsAtWork={toolsAtWork(features.toolchain)} startInstead={startInstead(chatSession?.failure?.start)}
                        entriesOff={entriesOff} onPutBackEntry={scoped || readOnly ? undefined : onPutBackEntry}
                        notSaved={chatSession?.notSaved ?? null}
                        onSaveChat={scoped || readOnly ? undefined : onSaveChat}
                        onAccountRetry={chatThread && onAccountRetry && !scoped && chatSession?.accountPaused ? () => onAccountRetry(chatThread.agentId) : undefined}
                        onSendAllKept={readOnly ? undefined : onSendAllKept}
                        sending={sendAll ?? null}
                        onSwitchAccount={scoped || readOnly ? undefined : onSwitchToAccount}
                        onSwitchNow={chatThread && onSwitchNow && !scoped && !readOnly ? () => onSwitchNow(chatThread.agentId) : undefined}
                    />
                    </ShownContext.Provider>
                    </ErrorBoundary>
                </div>
            </div>
        </div>
        </WeighContext.Provider>
        </ApprovalsBehindContext.Provider>
        </TynnTooOldContext.Provider>
        </WorkspaceColorsContext.Provider>
    );
}
