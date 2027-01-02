import { AgentDetailCache, chatSubscriptionId } from './agent-detail.js';
import type { AskAgentMail } from './components/AgentMailButton.js';
import { CommandWindow } from './components/CommandWindow.js';
import { FlowEditorWindow } from './components/FlowEditorWindow.js';
import { WhatsNewWindow } from './components/WhatsNewWindow.js';
import { ElevationPrompt } from './components/ElevationPrompt.js';
import { ConnectDialog } from './components/ConnectMenu.js';
import { OPEN_SHARE_LINK_ACTION, connectPaletteActions, mergeWorkstationRead, type ConnectProgress } from '../core/connect-machine.js';
import { WHATS_NEW_ROUTE } from '../core/whats-new.js';
import type { CommandItem } from '../core/command-window.js';
import { parsePromptLibrary, promptForPress, promptPaletteItems, promptTarget, type SavedPrompt } from '../core/prompt-library.js';
import { FTQ_NUDGE_TEXT, bindingsFrom, hotkeyAction } from '../core/hotkeys.js';
import { sendKeyFrom } from '../core/send-key.js';
import { setSendKey } from './send-key-store.js';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { failureButton, goneKeys, waitingFailures, withoutAbout } from './alert-list.js';
import { signedInNoticesOver } from '../core/signed-in-notice.js';
import { useAlerts, useAlertToasts } from './use-alerts.js';
import { ChatDraftKeeper } from '../core/chat-draft-keeper.js';
import { TypingBoard, TypingSender } from '../core/typing-mirror.js';
const noLocalState = () => null;
const noLocalSubscription = () => () => {};
import { ROW_EMOJI, ROW_EMOJI_MS, type RowSignalKind } from '../core/agent-signals.js';
import type { Headroom } from '../core/headroom.js';
import { mailSignals, type MailSignal } from '../core/mail-signals.js';
import { addExchange, firstTold, liveExchanges, nextExchangeEnd, type OutsideExchange } from '../core/outside-comms.js';
import { arrive, NO_PULSES, pulse, pulsingIds, type Pulses } from '../core/view-requests.js';
import { CHAT_LIVE_LINES } from '../core/chat-window.js';
import { useOlderChat, usePhoneOlder } from './older-chat.js';
import { DEFAULT_ROUTE, canonicalAgentRoute, carryChat, formatRoute, parseRoute, routeWorkspace } from '../core/route.js';
import { takeOverTerminalOf } from '../core/take-over-route.js';
import { chatPickAfter, chatSubjectFor, resolveChatAgent } from '../core/chat-scope.js';
import { parseTabs, workspaceViewRoute } from '../core/workspace-tabs.js';
import { addressOf, addressed, type AddressContext } from '../core/address.js';
import { currentAddress, replaceAddress, routeFor, useAddressBack, useAddressInScope, useAddressQualifier, windowBridge, windowChromeOf } from './window-address.js';
import { answerOutcome, deckVisualsAnswer, remoteQuestionFeed } from './remote-questions-feed.js';
import { Button, browserPlatformHints, detectPlatform, setThemePreference } from '@particle-academy/react-fancy';
import { themePreferenceFrom } from '../core/theme.js';
import { Shell } from './Shell.js';
import { mayAskLock, useAskLockOnFocus } from './lock-ask.js';
import { openSiteHere, siteGuestOf, useSharedSites } from './shared-sites-view.js';
import { chatSubjectInScope, routeInScope, windowScopeOf } from '../core/workspace-window.js';
import { TakeOverWindow } from './components/TakeOverWindow.js';
import { RemoteRefusalBar } from './components/RemoteRefusalBar.js';
import { FilesWindow } from './components/FilesWindow.js';
import { conflictMessage, pauseMessage, resumeMessage } from '../core/files-popout.js';
import { dockHolder, ofPanel, pinPanel, routeAfterPin, type PinnedPanel } from '../core/dock.js';
import { approvalChoice, chatAction, globalAction, isTypingTarget } from '../core/keys.js';
import { seenNow } from '../core/sent-rows.js';
import { chatAgentsKey, chatSendFor, chatThreadFrom, observedMail, rememberThread, withDrafts, type Draft } from '../core/chat-view.js';
import { useGoneAgents, useUnsent } from './use-unsent.js';
import { answerLost, deliverChat, type ChatSendOutcome } from '../core/chat-send.js';
import { heldForSeveral, waitingWith, type StartRefused } from '../core/start-refused.js';
import { useTakeOvers } from './use-take-overs.js';
import { sendAll, type SendAllItem, type SendAllState, type SendOutcome } from '../core/send-all.js';
import type { Attachment } from '../core/prompt-content.js';
import { copyToClipboard } from './clipboard.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, SERVABLE, pageBridge, probeRemote, tynnBoardHostOf, tynnIssuesHostOf, type AgentDetail, type GenieBridge, type GenieSnapshot } from './bridge.js';
import { setDashboardFilter } from './dashboard-filter.js';
import { useHostHome, withPickerStart } from './host-home.js';
import { NOT_SAVED_DECK_PREFIX, SAVE_CHAT_OPTION } from '../core/not-saved.js';
import { WorkInHand } from './work-in-hand.js';
import { fixStart, phoneStartFixes } from './start-fix.js';
import { switchedOffIds, type CodexPutBack } from '../core/codex-not-used.js';
import { useRunningHeard } from './use-running-heard.js';
import { isReadAlone } from '../core/mail-reads.js';
import { formStaysOpen, toolchainRefusalOf, type ActOutcome, type FeatureAction } from './features.js';
import { useFeatures } from './use-features.js';
import { SHOW_TERMINAL_OPTION, showTerminalRoute } from '../core/terminal-surface.js';
import { useSmallNotices, type Raise } from './small-notices.js';
import { refusalReason } from './site-actions.js';
import { deckAnswerRoute } from '../core/deck-resolve.js';
import { deckApproval, refusalWords } from '../core/approval-answering.js';
import { ALERT_KINDS, toastFor, type AlertKind } from '../core/alerts.js';
import { toolchainSecurityAlerts } from '../core/toolchain-alerts.js';
import type { ToolStatus } from '../core/toolchain.js';
import { setCustomSoundLoader } from './alert-sound.js';
import type { SoundCue } from '../core/sound-cues.js';
import { useActivityLog } from './use-activity-log.js';
import { PinsContext, usePins } from './use-pins.js';
import { isAlertUrl } from '../core/security-notices.js';
import { cueHandledOf, SoundCuesContext, type CueHandled, type SoundCuesView } from './sound-cues-context.js';
import { limitToast } from '../core/limit-alerts.js';
import { accountSwitchOutcomeOf, accountSwitchToast } from '../core/account-switch.js';
import type { AccountKeyRequest, KeepKeyResult } from '../core/account-key.js';
import { PAID_PER_USE, PAYMENT_UNKNOWN } from '../core/account-payment.js';
import { accountsActionOf, confirmedAction, type AccountsAction, type AccountsActResult } from '../core/account-settings.js';
import { TakeControlContext } from './components/ChatHeldSend.js';
import { AgentWindows, connectRemote, type RemoteClient, type RemoteState, type BrowseAbout } from './remote-bridge.js';
import { redialer } from './remote-redial.js';
import { HostReturning } from './components/HostReturning.js';
import { lockedOutAfter, type LockedOut } from '../core/machine-lock.js';
import { LockedOutPanel } from './components/LockedOutPanel.js';
import { hostReconnect, type HostHold } from './host-reconnect.js';
import { HOST_MIN_BUILD } from '../core/host-version.js';
import { ApprovalHold, ApprovalHoldContext } from './approval-hold.js';
import { useApprovalAnswers } from './use-approval-answers.js';
import { useSentAnswers } from './use-sent-answers.js';
import { useAccounts } from './use-accounts.js';
import { pushed, useSnapshot } from './use-snapshot.js';
import { everyWorkspace } from '../core/press-over.js';
import { handoffWords } from '../core/handoff-words.js';
import { useHostSays, useLetGo } from './components/HostButton.js';
import type { Theirs } from './working.js';
import type { AuthRequest } from '../core/remote-protocol.js';
import type { DeckItem } from '../core/deck.js';
import { copyText } from './components/CopyText.js';
import type { TreeNode } from '../core/files-panel.js';
import { fromBase64 } from '../core/mobile-wire.js';
import type { AgentReadProblem } from './components/AgentReadState.js';
import { deviceAuth, forgetLinkMachines, knownHosts, moveRememberedTokens, openRemoteHost, relayWorkstationOf, remoteFromSearch, remoteNameFromSearch, remoteUrl, rememberedTokens, rememberWorkstation, type KnownHost } from './remote-session.js';
import { RelayConnecting } from './components/RelayConnecting.js';
import { afterAccessChange, asksSignIn, connectEnded, YOU_LEFT, dialsOnSignIn, endedView, noAnswer, NOT_ALLOWED, overForGood, lineLost, withAsking, type RelayConnect } from '../core/relay-connect.js';
import { channelTransport, watchTynnSignIn, type RelayClientTransport, type TynnWorkstationList, type TynnWorkstationRow } from './relay-transport.js';
import { ShareWorkspaceModal } from './components/ShareWorkspaceModal.js';
import { decideSyncDoor, ownersOnlyThere, renewKeyDoor, settleSyncDoor, shareDoor } from './share-door.js';
import { onlyLook, onlyLookWords } from '../core/only-look.js';
import { OnlyLookProvider, useOnlyLook } from './only-look.js';
import { tynnUse } from '../core/owners-tynn.js';
import { tynnClosedFor, tynnDoor } from './tynn-door.js';
import { useWeighBy, WeighContext } from './request-weights.js';
import { HostPathPicker, HostPathPickerContext, type PickHostPath } from './components/HostPathPicker.js';
import { AddWorkspaceModal } from './components/AddWorkspaceModal.js';
import { AddWorkspaceWizard, type SourceReadView } from './components/AddWorkspaceWizard.js';
import type { GithubAsk } from './components/AgiRemoteChoice.js';
import { GITHUB_ROUTE, type RepoListing } from '../core/github.js';
import type { TynnLinkApi } from './components/TynnProjectLink.js';
import { ImportedAgentsModal } from './components/ImportedAgents.js';
import { NewAgentModal } from './components/NewAgentModal.js';
import type { NewAgentStart } from '../core/agent-create.js';
import { OffersDialog } from './components/OffersDialog.js';
import { SaveToRepoDialog } from './components/SaveToRepoDialog.js';
import { importedAgentsOffer, type ImportedAgent, type SharedOnly } from '../core/agent-adoption.js';
import { leftInTynnWords, LOOK_AGAIN_MS, lookedAgain, type ArchiveAnswer, type ArchivedAgent, type LeavingChoice } from '../core/agent-archive.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import { pickerStart } from '../core/add-workspace.js';
import { PluginEditorsContext } from './plugin-editors-context.js';
import { PanelHostContext } from './components/PluginPane.js';
import type { ClaimingEditor } from '../core/plugin-editors.js';

const NO_PLUGIN_EDITORS: readonly ClaimingEditor[] = [];
import { ConnectRemote } from './components/FeatureSurfaces.js';
import { upgradeHost as runHostUpgrade, type HostUpgradeStep } from '../core/host-upgrade.js';
import { hasFullControl } from '../core/full-control.js';
import { hostBehind, hostUpdatesFromHere, hostUpdateOffered, hostUpdateRunning, runHostUpdate, type HostUpdateStep } from '../core/host-update-offer.js';
import { HostUpdatePrompt } from './components/HostUpdatePrompt.js';
import { openedHere } from './opened-here.js';
import { DEPLOY_NOTICE_OPEN, deployNoticeAt } from '../core/deploy-notices.js';
import { useOwnTynnSignIn } from './own-tynn-sign-in.js';
import { DEVICES_LOST_DECK_ID, DEVICES_OPEN_OPTION, REMOTE_ACCESS_ROUTE } from '../core/paired-devices-notice.js';
import { KEPT_DISK_DECK_ID, KEPT_DISK_OPEN_OPTION, STORAGE_ROUTE } from '../core/kept-files.js';
import { webSocketTransport } from './ws-transport.js';
import { MOBILE_PATH, councilsOnPhone, deviceLabelFromUserAgent, fitWithin, mobileEntry, mobileHash, mobilePhase, mobileView, previewKind, previewMime, reconnectDelay, type MobileEntry } from '../core/mobile.js';
import { useAskOnce } from './use-councils.js';
import { offerKeep, phonePlatform } from '../core/pairing-guide.js';
import { answerDeckForm, answerWaiting } from './deck-answer.js';
import { answerGoing, answersOf, keepAnswersWith, useWithLeftAnswers } from './kept-answers.js';
import { deviceAnswers } from './kept-answers-device.js';
import { formsOf, keepFormsWith, whenDeleted } from './kept-forms.js';
import { deviceForms } from './kept-forms-device.js';
import { filesOf, keepFilesWith, letFilesGo, unsavedIn } from './kept-files.js';
import { deviceFiles } from './kept-files-device.js';
import type { QuestionImageDraft } from '../core/question-images.js';
import { ComplianceBody } from './components/CompliancePage.js';
import { DeployTab } from './components/DeployPage.js';
import { complianceLink, waitingHere } from '../core/compliance-view.js';
import type { Surface } from '../core/rail-view.js';
import { MobileAgent, MobileCompliance, MobileConnecting, MobileCouncils, MobileDeployment, MobileFileView, MobileFiles, MobileLocked, MobilePair, MobilePinned, MobileShell, type MobilePreview, type PhoneControl } from './components/MobileShell.js';
import type { ChatThread } from './components/ChatFlyout.js';
import type { AgentOpsProps } from './components/AgentView.js';
import type { WorkspaceOpsProps } from './components/Workspace.js';
import { MoveWorkspaceFollowers } from './components/MoveWorkspaceCard.js';
import type { AddPreviewView } from './components/AddWorkspacePreview.js';
import { addConfirmer } from './add-confirm.js';
import { mcpRows, workspaceMcpRows } from '../core/agent-mcp.js';
import { failureWords, tynnPlanner } from './tynn-plan.js';
import type { TynnProjectsView } from './components/TynnProjectPicker.js';
import { applyOutcome, providerSwitchAfter, switchOutcome, type DeletePlan, type ProviderSwitchState } from '../core/agent-ops.js';
import type { ModelChoices } from '../core/provider-models.js';
import type { Diagnosis } from '../core/workspace-model.js';
import type { RepoEntry } from '../core/repo-registry.js';
import { comingOf, stoppedByYouIn, folderNotFound, workspaceFault, type WorkspaceFault } from '../core/dashboard-view.js';
import { useFilesPopped } from './use-files-popped.js';
import { useDockNotices } from './dock-notice.js';
import { useFilesWaiting } from './use-files-waiting.js';
import { moveFilePanel } from './file-window-action.js';
import { useAppInboxView } from './use-app-inbox-view.js';
import { openExistingFolder } from './open-existing.js';
import { useAgentFiles } from './use-agent-files.js';
import { PutAwayContext, usePutAwayOf } from './put-away.js';
import { ShownComputerContext, useAlertFrom, useAtComputer, useReadHere } from './shown-computer.js';
import { useShareView } from './use-share-view.js';
import { forgetPairedHost } from './forget-paired-host.js';
import { workspaceLabel } from '../core/workspace-label.js';
import { openYours } from '../core/feature-press.js';
import { useComposerFocusLog } from './composer-focus-log.js';
import type { AppInboxCardProps, AppInboxCardState } from './components/AppInboxCard.js';
import type { AppSourceKind } from '../core/app-inbox.js';

/**
 * THE APP — the effects, and nothing else.
 *
 * `Shell` renders; this wires it to the hash and to the bridge. Everything testable lives in
 * `Shell`, which is why this file is short enough to read in one go.
 *
 * ## The route lives in the hash
 *
 * `location.hash` carries `genie://…` verbatim, which buys the back button, refresh and deep
 * links with no router. Navigation writes the hash; the hash writes the view. **Nothing holds
 * a second copy of "where am I"** — two copies is how a rail highlights one surface while the
 * body shows another.
 *
 * ## Which surfaces exist
 *
 * `SERVABLE` lives in `bridge.ts` because the rail's rows are DERIVED from it. Two lists would
 * drift, and the failure is silent in both directions: a row that navigates to a surface the
 * shell cannot render, or a surface that renders with nothing pointing at it — which is §0.4
 * again. **Add a surface in the commit that makes it render, never before.**
 */

function useRoute(): [string, (route: string) => void] {
    const [route, setRoute] = useState<string>(() =>
        typeof window === 'undefined' ? DEFAULT_ROUTE : window.location.hash.slice(1) || DEFAULT_ROUTE,
    );

    useEffect(() => {
        const onHash = () => setRoute(window.location.hash.slice(1) || DEFAULT_ROUTE);
        window.addEventListener('hashchange', onHash);
        // Seed the address on first load so the bar and the view agree from the first paint.
        replaceAddress((at) => at || DEFAULT_ROUTE, '');
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    // Assigning the hash pushes a history entry, which is what makes Back work. Deliberately
    // not `replace`: a navigation a person made is a place they can come back from.
    return [route, (next: string) => { window.location.hash = next; }];
}

/**
 * The theme SETTING applied, and the host's navigation requests honoured. The `theme` setting existed and was
 * never read (the owner's light desktop showed a dark Genie with a white composer); the tray's Settings… needs
 * a way to move this window. Both are effects of data the renderer already has.
 */
function useHostRequests(bridge: GenieBridge | undefined, settings: Readonly<Record<string, boolean | string>> | null, onWhatsNew: () => void): void {
    const theme = themePreferenceFrom(settings);
    useEffect(() => { if (theme) setThemePreference(theme); }, [theme]);
    const whatsNew = useRef(onWhatsNew);
    whatsNew.current = onWhatsNew;
    useEffect(() => {
        if (!bridge?.onNavigate) return;
        // What's new (Help → What's new, Tynn #762) opens OVER whatever page is showing — it is not a page of its own.
        const onWhatsNew = () => whatsNew.current();
        return bridge.onNavigate((route) => {
            if (route === WHATS_NEW_ROUTE) { onWhatsNew(); return; }
            window.location.hash = `#${route}`;
        });
    }, [bridge]);
}

/**
 * EVERY CHAT'S KEPT DRAFT (genie#1261, core/chat-draft-keeper.ts): read from this machine's main once per bridge, and
 * `'loading'` until then, so no composer mounts before its draft is there to start from. A pending write is flushed when
 * the page goes (a reload, a quit), so the last words typed are not lost to the debounce. A bridge with no drafts (a
 * remote host) keeps none.
 */
function useChatDrafts(bridge: GenieBridge | undefined): ChatDraftKeeper | 'loading' | undefined {
    const port = bridge?.chatDrafts;
    const keeper = useMemo(() => (port ? new ChatDraftKeeper(port, { setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) }) : undefined), [port]);
    const [loaded, setLoaded] = useState<ChatDraftKeeper | null>(null);
    useEffect(() => {
        if (!keeper) return undefined;
        let live = true;
        void keeper.load().then(() => { if (live) setLoaded(keeper); });
        const flush = (): void => keeper.flush();
        window.addEventListener('pagehide', flush);
        return () => { live = false; window.removeEventListener('pagehide', flush); keeper.flush(); };
    }, [keeper]);
    if (!keeper) return undefined;
    return loaded === keeper ? keeper : 'loading';
}

/**
 * WHAT THE OTHER PERSON IS TYPING (Tynn #730, core/typing-mirror.ts): this window's composer text goes to the host as
 * `agents.typing`, throttled; what another window on the chat's agent is typing comes back and is shown over the
 * composer until it is cleared or goes quiet. Each window is its own source, so its own typing never comes back to it.
 */
function useTypingMirror(bridge: GenieBridge | undefined, agentId: string | null): {
    onTyping: ((agentId: string, text: string) => void) | undefined;
    peer: { label: string | null; text: string } | null;
} {
    const agents = bridge?.agents;
    const source = useMemo(() => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `w${Math.random().toString(36).slice(2)}`), []);
    const sender = useMemo(() => (agents?.typing
        ? new TypingSender((id, text) => { void agents.typing!(id, text, source).catch(() => {}); }, { setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) })
        : null), [agents, source]);
    const board = useMemo(() => new TypingBoard(source), [agents, source]);
    const [, redraw] = useState(0);
    useEffect(() => {
        if (!agents?.onTyping) return undefined;
        return agents.onTyping((event) => { if (board.apply(event, Date.now())) redraw((n) => n + 1); });
    }, [agents, board]);
    // A line fades on its own: the window draws again when it does.
    const fade = board.nextFade();
    useEffect(() => {
        if (fade === null) return undefined;
        const timer = setTimeout(() => redraw((n) => n + 1), Math.max(0, fade - Date.now()) + 10);
        return () => clearTimeout(timer);
    }, [fade]);
    const onTyping = useMemo(() => (sender ? (id: string, text: string) => sender.change(id, text) : undefined), [sender]);
    return { onTyping, peer: agentId ? board.line(agentId, Date.now()) : null };
}

/** Every agent's last detail, for the first frame of a switch (agent-detail.ts). One per window. */
const detailCache = new AgentDetailCache<AgentDetail>();

/** The places of this window whose read of an agent was refused: once one of them reads it, the others do too (Tynn #1260). */
const unread = new WeakMap<GenieBridge, Set<{ readonly agentId: string; readonly again: () => void }>>();

/**
 * One agent's detail, with `resolved` reported separately.
 *
 * `detail === null` is **two different states** — "we have not asked yet" and "no such agent"
 * — and the Shell renders a not-found for the second. Merging them would flash an error on
 * every navigation to a perfectly good agent while its detail loaded.
 */
export function useAgentDetail(
    bridge: GenieBridge | undefined,
    agentId: string | null,
    /** Settle an agent ROUTE reached by name on its id. Off for the chat subject: its id must not rewrite the agent route. */
    settle = true,
): { detail: AgentDetail | null; resolved: boolean; problem?: AgentReadProblem } {
    /** `problem` (Tynn #1260): why it could not be read, or is not kept up any more; Retry asks again. */
    const [state, setState] = useState<{ detail: AgentDetail | null; resolved: boolean; problem?: AgentReadProblem }>({
        detail: null,
        resolved: false,
    });

    useEffect(() => {
        if (!bridge || agentId === null) {
            setState({ detail: null, resolved: false });
            return;
        }

        let live = true;
        // A switch opens with THIS agent's last detail (none if not seen yet) — never the previous agent's ledger under
        // the new one's name, and never an empty frame for an agent already seen (the flash, 2026-10-16).
        setState(detailCache.show(agentId));

        let off: (() => void) | null = null;
        let retryOff: (() => void) | null = null;
        let reading = false;
        /** In words where the agent is shown (Tynn #1260); `null` = it is read again. */
        const said = (reason: string | null): void => setState(({ problem: _was, ...s }) => (reason === null ? s : { ...s, problem: { reason, retry: () => refusedHere.again() } }));
        const refusedHere = { agentId, again: () => { said(null); read(); } };
        const refused = unread.get(bridge) ?? new Set<{ readonly agentId: string; readonly again: () => void }>();
        unread.set(bridge, refused);
        const failed = (error: unknown): void => {
            reading = false;
            if (!live) return;
            // A failed read is not a not-found answer. Keep this agent's cached detail (or loading state).
            try {
                console.error('Could not read agent detail.', error);
                const reason = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
                const closed = reason.includes('the connection closed') || reason.includes("Genie's agent host is not connected; it is being restarted.");
                // Retry a closed link on an actual host update, never permission failures or on a timer.
                if (!closed) {
                    retryOff?.(); retryOff = null;
                    refused.add(refusedHere);
                    said(reason || 'Genie did not say why.');
                    return;
                }
                if (!retryOff) retryOff = bridge.subscribe(() => read());
            } catch { /* A refused retry subscription or diagnostic reporter must not escape the failure handler. */ }
        };
        const read = (): void => {
            if (!live || reading) return;
            reading = true;
            try {
                void bridge.agentDetail(agentId).then((detail) => {
                    reading = false;
                    if (!live) return;
                    retryOff?.(); retryOff = null;
                    off?.(); off = null;
                    // Live updates by the RESOLVED id: main pushes on a channel keyed by id, and a route may name the agent
                    // (`chat=moic`) — subscribing by that name heard nothing, so the chat never saw a reply arrive.
                    const id = chatSubscriptionId(agentId, detail);
                    // A push is a transition (use-snapshot.ts `pushed`): typing is committed before it.
                    // Every detail LANDS through the cache (Tynn #659): one whose rows are still pending shows this agent's kept rows.
                    if (id !== null) off = bridge.subscribeAgent(id, (next) => { if (!live) return; const shown = detailCache.land(agentId, next); pushed(() => setState((s) => ({ detail: shown, resolved: true, ...(s.problem ? { problem: s.problem } : {}) }))); }, (reason) => { if (live) said(reason); });
                    // Reached by name (the rail's `genie` row): settle on the id, so the live channel and every
                    // link key correctly. `replace`, so Back still leaves the agent rather than bouncing here. Only the address
                    // that asked for this agent: another one may have been asked for while it was read (Tynn #1267).
                    if (detail && settle && replaceAddress((at) => canonicalAgentRoute(at, agentId, detail.agent.id), '')) return;
                    setState({ detail: detailCache.land(agentId, detail), resolved: true });
                    refused.delete(refusedHere);
                    for (const other of [...refused]) if (other.agentId === agentId || other.agentId === detail?.agent.id) { refused.delete(other); other.again(); }
                }).catch(failed);
            } catch (error) { failed(error); }
        };
        read();
        return () => { live = false; refused.delete(refusedHere); off?.(); retryOff?.(); };
    }, [bridge, agentId]);

    return agentId === null ? { detail: null, resolved: false } : state;
}

/** Once the roster is known, a stale route cannot keep watching an identity the host has hidden. */
function visibleAgentSubject(snapshot: GenieSnapshot, subject: string | null): string | null {
    if (subject === null || snapshot.workspaces === null) return subject;
    if (subject === 'genie' || subject === snapshot.osAgent?.id) return subject;
    return resolveChatAgent(subject, snapshot.agents) ? subject : null;
}

/**
 * Where THIS machine's Genie browser opens for a remote window's machine, and what it is called: over this window, on its
 * display (Tynn #739). genie-host opens it (deviceLink.openBrowser, Tynn #941); this is only where, never which.
 */
function browserView(): import('./device-channels.js').BrowserView {
    if (typeof window === 'undefined') return {};
    return { title: document.title, anchor: { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight } };
}

/**
 * What this machine lends a window of another one, whether Tynn or an address reached it (Tynn #1078): the Genie browser on
 * that machine's sites, and the word of which sites those are for its picker. A Take Over window says none.
 */
function browserLent(net: NonNullable<GenieBridge['tynnNetwork']>, channel: string, companion: boolean): Pick<NonNullable<Parameters<typeof connectRemote>[3]>, 'browse' | 'browseSites'> {
    return {
        ...(net.openBrowser ? { browse: (address: string | undefined, hosts: readonly string[], about?: BrowseAbout) => net.openBrowser!(channel, address ?? null, hosts, { ...browserView(), ...about }) } : {}),
        ...(net.browserSites && !companion ? { browseSites: (hosts: readonly string[], notice: string | null) => net.browserSites!(channel, hosts, notice) } : {}),
    };
}

/** The own window's cached bridge, including local protocol families and retained native window/channel ports. */
function ownWindowBridge(): GenieBridge | undefined {
    return typeof window === 'undefined' || window.genie === undefined ? undefined : pageBridge(window.genie);
}

/**
 * DRIVING ANOTHER MACHINE (§6.8). One client at a time; its bridge replaces the local one while
 * connected; the token a PIN pairing mints is remembered per host in this device's own storage.
 */
function useRemote(): { client: RemoteClient | null; shownAt: string | null; state: RemoteState | null; remembered: string[]; known: KnownHost[]; bound: string | null; boundEntered: string | null; connect: (input: { host: string; pin: string; label: string; entered?: string }) => Promise<boolean>; disconnect: () => void; reconnect: () => void; returnTo: () => void; /** Why the connection ended that is being made again; `null` when none is. */ returning: string | null; /** The machine that Reconnect brings back; `null` where it cannot. */ returnsTo: string | null; /** Known: this window has the machine updated. */ restarts: boolean; lockedOut: LockedOut | null; forget: (url: string) => void; upgrade: HostUpgradeStep | null; upgradeHost: () => void; hostUpdate: RemoteHostUpdate; tynnWorkstations: TynnWorkstationList | null; reloadTynnWorkstations: () => void; recheckTynnWorkstations: () => void; tynnRefresh: ConnectProgress; boundName: string | null; relayConnect: RelayConnect; takeControl: () => Promise<{ ok: true } | { ok: false; reason: string } | undefined>; clearRefusal: () => void; url: string | null; agentMail: AskAgentMail | null | undefined } {
    const [client, setClient] = useState<RemoteClient | null>(null);
    // The address `client` was dialled at.
    const [clientAt, setClientAt] = useState<string | null>(null);
    const [state, setState] = useState<RemoteState | null>(null);
    // The paired machine is locked (Tynn #1351): shown over every try, until it lets this window in or says something else.
    const [lockedOut, setLockedOut] = useState<LockedOut | null>(null);
    useEffect(() => { setLockedOut((before) => lockedOutAfter(before, state)); }, [state]);
    // The channel of the workstation this window visits, whose agent mail is the channel's (Tynn #1268); null = none, or a device paired by PIN.
    const [visiting, setVisiting] = useState<string | null>(null);
    // THE HOST DIALS OTHER MACHINES AND HOLDS THEIR TOKENS (P3.4 cut e): this window has a channel, and the addresses that are paired.
    const local = ownWindowBridge();
    const link = local?.deviceLink;
    const pairedNow = useRef<string[]>([]);
    /** The machines the person forgets, asked about what is unsaved there: a share link's that ends by itself is not one. */
    const givenUp = useRef(new Set<string>());
    const unmoved = useRef<string[]>([]);
    const hosts = typeof window === 'undefined' ? null : knownHosts(window.localStorage, {
        hosts: () => pairedNow.current,
        forget: (url) => {
            void forgetPairedHost(() => link?.forget(url), readPaired, (reason) => { givenUp.current.delete(url); setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: reason })); }, () => { pairedNow.current = pairedNow.current.filter((u) => u !== url); if (givenUp.current.delete(url)) letFilesGo(url); });
        },
    });
    const [remembered, setRemembered] = useState<string[]>([]);
    // The hosts this device has connected to (Tynn #819), and the host THIS window is bound to (a remote host's window).
    const [known, setKnown] = useState<KnownHost[]>(() => hosts?.list() ?? []);
    const [bound] = useState<string | null>(() => (typeof window === 'undefined' ? null : remoteFromSearch(window.location.search)));
    // A Tynn workstation's window: the machine's NAME (from the window that opened it, else Tynn's list) and where its
    // connection stands, step by step (core/relay-connect.ts). Never the raw `relay:<id>`.
    const [boundName, setBoundName] = useState<string | null>(() => (typeof window === 'undefined' ? null : remoteNameFromSearch(window.location.search)));
    const [relayConnect, setRelayConnect] = useState<RelayConnect>({ kind: 'working', step: 'tynn' });
    /*
     * A HOST ON AN OLDER GENIE, AND A HOST THAT RESTARTS (Tynn #651). `hostHold` is what the connect screen says while
     * the window dials by itself (host-reconnect.ts): `lost` ("The connection to aion was lost. Connecting again…"), `ended` (why the
     * connection ended, `endedWith`), or `skew` (the update sentence, `skewView`). Each dial's own steps stay underneath, and show again once the hold lifts.
     */
    const [hostHold, setHostHold] = useState<HostHold>(null);
    const hostHoldNow = useRef<HostHold>(null);
    const [skewView, setSkewView] = useState<RelayConnect | null>(null);
    const [endedWith, setEndedWith] = useState<string | null>(null);
    // This client's own build, the one a skewed host is told to update to.
    const clientBuild = useRef<string | null>(null);
    useEffect(() => { void local?.features?.snapshot().then((f) => { clientBuild.current = f.version ?? null; }, () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const last = useRef<{ url: string; label: string } | null>(null);
    // A TAKE OVER WINDOW for another machine (Tynn #529 part A): the ticket main handed it, read once; it connects as the
    // driving window's companion with it, and never drives.
    const companionTicket = useRef<string | null>(null);
    // THE TYNN NETWORK (Tynn #837): main holds a Tynn workstation's connection; this window has a channel to it.
    const net = local?.tynnNetwork;
    const [tynnWorkstations, setTynnWorkstations] = useState<TynnWorkstationList | null>(null);
    // Read Tynn's list again: after a role change (W6), and each time the Connect menu or ⌘K opens (M0 finding 1). The last
    // list stays on screen while it is read; a failure keeps it and says why, with Retry (core/connect-machine.ts).
    const [tynnRefresh, setTynnRefresh] = useState<ConnectProgress>({ kind: 'idle' });
    const tynnListNow = useRef<TynnWorkstationList | null>(null);
    useEffect(() => { tynnListNow.current = tynnWorkstations; }, [tynnWorkstations]);
    // What Tynn listed, on screen; a share link's machine an earlier Genie remembered goes out with it (Tynn #1299).
    const showTynnList = (list: TynnWorkstationList) => {
        tynnListNow.current = list;
        setTynnWorkstations(list);
        if (hosts) { forgetLinkMachines(hosts, list); setKnown(hosts.list()); }
    };
    // The same read without a word: only an answer changes what is shown, so a machine whose visit is over leaves.
    const recheckTynnWorkstations = () => { void net?.workstations().then((next) => { if (next.ok) showTynnList(next); }, () => {}); };
    const reloadTynnWorkstations = () => {
        if (!net) return;
        setTynnRefresh({ kind: 'working', step: 'Asking Tynn…' });
        const settle = (next: TynnWorkstationList) => {
            const merged = mergeWorkstationRead(tynnListNow.current, next);
            showTynnList(merged.list);
            setTynnRefresh(merged.problem ? { kind: 'failed', reason: merged.problem } : { kind: 'idle' });
        };
        net.workstations().then(settle, (error: unknown) => settle({ ok: false, reason: error instanceof Error ? error.message : String(error) }));
    };
    const onSignedIn = useRef<() => void>(() => {});
    // Read again whenever this Genie's Tynn sign-in changes (Tynn #850): read once at open, signing in afterwards left it
    // saying "sign in to Tynn".
    useEffect(() => {
        const features = ownWindowBridge()?.features;
        if (!net || !features) return;
        const read = () => { void net.workstations().then(showTynnList, (error: unknown) => setTynnWorkstations({ ok: false, reason: error instanceof Error ? error.message : String(error) })); };
        return watchTynnSignIn(features, (signedIn) => { read(); if (signedIn) onSignedIn.current(); });
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!client) return;
        const off = client.onState(setState);
        // What changed before this listener was on (the welcome's take, Tynn #529) is read now, not at the next change. Why this dial was
        // refused is said here and not by the client: an answer that came before this stays (Tynn #1736).
        setState((s) => { const now = client.state(); return !now.connected && now.lastRefusal === null && s?.lastRefusal ? { ...now, lastRefusal: s.lastRefusal } : now; });
        return off;
    }, [client]);

    // As each was entered, for the form (Tynn #1273). What is dialled, and what a pairing is found by, is pairedNow's own address.
    const showRemembered = (): void => setRemembered(pairedNow.current.map((url) => hosts?.entered(url) ?? url));
    const readPaired = async (): Promise<void> => {
        if (!link) return;
        pairedNow.current = await link.hosts().catch(() => pairedNow.current);
        showRemembered();
        setKnown(hosts?.list() ?? []);
    };
    // Before the first connection: an earlier Genie's tokens move to the host, and the host says what is paired. What did not move is tried again at the next connection.
    const preparing = useRef<Promise<void> | null>(null);
    const prepare = (): Promise<void> => {
        if (!link) return Promise.resolve();
        if (preparing.current && unmoved.current.length === 0) return preparing.current;
        preparing.current = moveRememberedTokens(window.localStorage, link).then((left) => { unmoved.current = left; return readPaired(); });
        return preparing.current;
    };
    useEffect(() => { void prepare(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // The last dial's answer was Tynn's that the way in is over (Tynn #1320): it is said, not dialled again.
    const wayInOver = useRef(false);
    /** The last dial failed because Tynn did not answer (Tynn #1587). */
    const tynnSilent = useRef(false);
    /** The last dial over the tailnet failed for something only the person can do, such as typing the PIN (Tynn #1763). */
    const asksPerson = useRef(false);
    /** The machine this window was connected to and can be again with one press; `null` once only a PIN helps. Each dial starts from a state that names none (Tynn #1736). */
    const [returnsTo, setReturnsTo] = useState<{ readonly host: string; readonly url: string; readonly label: string } | null>(null);
    /**
     * THE CONNECTION THIS WINDOW STANDS BY, OR THE DIAL FOR ONE (Tynn #1736). Another dial, or Disconnect, puts its own in this place before
     * it closes the one before, so what this window closes itself is never taken for a loss, and a dial that was overtaken brings nothing.
     */
    const standing = useRef<{ close: () => void; /** The person typed it, and it has not answered yet. */ typed: boolean } | null>(null);
    /** The person ended the connection, until there is one again. */
    const leaving = useRef(false);
    const standBy = (typed: boolean): { close: () => void; typed: boolean } => {
        const before = standing.current, mine = { close: () => {}, typed };
        standing.current = mine;
        before?.close();
        return mine;
    };
    /**
     * Whether a connection is there and when it goes, from the connection itself: one that is lost in the moment it came is never drawn
     * (Tynn #1736). Heard after `connectRemote` heard it, so its state is the one this left.
     */
    const follow = (mine: NonNullable<typeof standing.current>, next: RemoteClient, transport: RelayClientTransport): void => {
        const tynn = bound !== null && relayWorkstationOf(bound) !== null;
        let wasUp = false;
        mine.close = () => next.close();
        next.onState((s) => {
            if (wasUp || !s.connected || standing.current !== mine) return;
            wasUp = true;
            leaving.current = false;
            setReturnsTo(s.host && last.current ? { host: s.host, ...last.current } : null);
            if (tynn) hostRedial.up(); else redial.up();
        });
        transport.onClose(() => {
            if (!wasUp || standing.current !== mine) return;
            if (tynn) lostOverTynn(next.state(), transport.closedBecause()); else lostWithoutTynn(next.state(), transport.closedBecause());
        });
    };
    // `entered`: the address the person typed in the form. A window opened on a machine, or a link made again, has none.
    const connectWith = ({ host, pin, label, entered }: { host: string; pin: string; label: string; entered?: string }): Promise<boolean> => {
            const url = remoteUrl(host);
            if (!url.ok) { setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: url.reason })); return Promise.resolve(false); }
            const mine = standBy(entered !== undefined);
            const overtaken = (): boolean => standing.current !== mine;
            setVisiting(null);
            const workstationId = relayWorkstationOf(url.url);
            if (workstationId !== null) {
                if (!net) { setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: 'Tynn workstations open from Genie on a desktop' })); return Promise.resolve(false); }
                last.current = { url: url.url, label };
                tynnSilent.current = false;
                wayInOver.current = false;
                setRelayConnect({ kind: 'working', step: 'tynn' });
                // Main says when Tynn gave the way in and it is reaching the machine.
                const offStep = net.onOpenStep?.((id, step) => { if (id === workstationId) setRelayConnect({ kind: 'working', step }); });
                return net.open(workstationId).then((opened) => {
                    offStep?.();
                    if (overtaken()) { if (opened.ok) net.close(opened.channel); return false; }
                    if (!opened.ok) {
                        const reason = hostHoldNow.current === 'changed' || hostHoldNow.current === 'ended' ? afterAccessChange(opened) : opened.reason;
                        tynnSilent.current = noAnswer(opened);
                        wayInOver.current = opened.over === true;
                        if (overForGood(reason)) wayInOver.current = true;
                        setRelayConnect({ kind: 'failed', step: opened.stage ?? 'tynn', reason, ...(opened.offline ? { offline: true } : {}), ...(opened.over === true ? { over: true } : {}), ...(opened.signIn === true && reason === opened.reason ? { signIn: true } : {}) });
                        setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: reason }));
                        return false;
                    }
                    setRelayConnect({ kind: 'working', step: 'host' });
                    const transport = channelTransport(net, opened.channel);
                    // A host older than this client needs is said as such, never as its protocol words (Tynn #651).
                    const next = connectRemote(transport, { kind: 'relay', label: label || 'another screen' }, label || 'another screen', { ...(companionTicket.current ? { companion: companionTicket.current } : { drive: true }), ...browserLent(net, opened.channel, companionTicket.current !== null), minBuild: HOST_MIN_BUILD, elevationPrompt: true });
                    follow(mine, next, transport);
                    setClient(next);
                    setClientAt(url.url);
                    setState(next.state());
                    return next.ready.then((r) => {
                        if (overtaken()) return false;
                        // Only once it let this window in: before that there is nothing to ask.
                        if (r.ok && !companionTicket.current) setVisiting(opened.channel);
                        if (r.ok && hosts) void rememberWorkstation(hosts, () => net.workstations(), { id: workstationId, name: next.state().host, at: Date.now() }).then(() => setKnown(hosts.list()));
                        if (!r.ok && r.skew) {
                            hostSkewed(r.skew.build, r.reason);
                            return false;
                        }
                        // The relay's or the host's own words beat the protocol's generic close.
                        if (!r.ok) {
                            const reason = transport.closedBecause() ?? r.reason;
                            tynnSilent.current = noAnswer({ reason });
                            if (overForGood(reason)) wayInOver.current = true;
                            setRelayConnect(connectEnded(reason));
                            setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: reason }));
                        }
                        return r.ok;
                    });
                });
            }
            if (!link || !net) { setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: 'other machines open from Genie on a desktop' })); return Promise.resolve(false); }
            asksPerson.current = false;
            return prepare().then(async () => {
                if (overtaken()) return false;
                const auth = deviceAuth(pin, label, pairedNow.current, url.url);
                if (!auth) {
                    asksPerson.current = true;
                    setReturnsTo(null);
                    const lastRefusal = unmoved.current.includes(url.url)
                        ? 'This device is paired with that machine, and this machine’s keychain has not taken the pairing yet. Unlock it, then try again.'
                        : 'type the PIN shown on that machine — this device has not paired with it yet';
                    setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal }));
                    return false;
                }
                last.current = { url: url.url, label };
                const opened = await link.open(url.url);
                if (overtaken()) { if (opened.ok) net.close(opened.channel); return false; }
                if (!opened.ok) { setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: opened.reason, lockedOut: null })); return false; }
                const transport = channelTransport(net, opened.channel);
                const ticket = companionTicket.current;
                const next = connectRemote(transport, auth, label || 'another screen', { ...(ticket ? { companion: ticket } : { drive: true }), ...browserLent(net, opened.channel, companionTicket.current !== null), elevationPrompt: true });
                // Dropped after it was up: the host's words, when it has some.
                transport.onClose(() => { const why = transport.closedBecause(); if (why && !overtaken()) setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: why })); });
                follow(mine, next, transport);
                setClient(next);
                setClientAt(url.url);
                setState(next.state());
                const r = await next.ready;
                if (overtaken()) return false;
                if (r.ok) {
                    // A known host, with its own name and when (Genie 1's remote.known). The host kept any token before it said welcome.
                    hosts?.noteConnected(url.url, next.state().host, Date.now(), entered);
                    await readPaired();
                }
                // The host's own words beat the protocol's generic close.
                else {
                    const reason = transport.closedBecause() ?? r.reason;
                    asksPerson.current = /not paired/i.test(reason);
                    if (asksPerson.current) setReturnsTo(null);
                    setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: reason }));
                }
                // Locked there (Tynn #1351): this window tries again by itself, also when it was never up. A Take Over window has its ticket once.
                if (!r.ok && next.state().lockedOut && bound !== null && ticket === null) redial.dropped();
                return r.ok;
            }).finally(() => { mine.typed = false; });
    };
    const connectTo = (url: string, label: string): Promise<boolean> => connectWith({ host: url, pin: '', label });
    // UPGRADE THE CONNECTED HOST (Tynn #822; Genie 1's remote.upgradeHost): its own updater over the link; the drop while
    // it restarts is expected, and the window reconnects until it answers (core/host-upgrade.ts).
    const [upgrade, setUpgrade] = useState<HostUpgradeStep | null>(null);
    const startUpgrade = (): void => {
        const c = client;
        const target = last.current;
        if (!c || !target) return;
        void runHostUpgrade({
            updates: { check: () => c.bridge.updates.check(), download: () => c.bridge.updates.download(), install: () => c.bridge.updates.install() },
            reconnect: () => connectTo(target.url, target.label),
            sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
            now: () => Date.now(),
            onStep: setUpgrade,
        });
    };
    /*
     * AN OUT-OF-DATE HOST (Tynn #1108): offered to its owner on connection, and from the host's menu at any time. `host.update`
     * starts the host's install (main/launcher-updates.ts); the window then reads `host.version` until the host answers on
     * another build. The link drops while it restarts: a Tynn workstation's window redials by itself, a tailnet host's is
     * dialled again here.
     */
    const [ownBuild, setOwnBuild] = useState<string | null>(null);
    useEffect(() => { void local?.features?.snapshot().then((f) => setOwnBuild(f.version ?? null), () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const [hostStep, setHostStep] = useState<HostUpdateStep | null>(null);
    const hostStepNow = useRef<HostUpdateStep | null>(null);
    const [updateDismissed, setUpdateDismissed] = useState<string[]>([]);
    const clientNow = useRef<RemoteClient | null>(null);
    useEffect(() => { clientNow.current = client; }, [client]);
    const startHostUpdate = (): void => {
        const c = client;
        if (!c || hostUpdateRunning(hostStepNow.current)) return;
        const step = (next: HostUpdateStep): void => { hostStepNow.current = next; setHostStep(next); };
        /*
         * WHO DIALS WHILE THE HOST RESTARTS. A link that was up redials by itself when it drops (a tailnet host's window:
         * remote-redial.ts; a Tynn workstation's: its own reconnect), so the flow only reads: a second dialer would close the
         * connection the first one had just brought back. Only a link that was UPDATE-ONLY (outside the support window) was
         * never up, so nothing else redials it: there the flow dials, the window's own Reconnect, one dial at a time.
         */
        const updateOnly = c.state().compatible === false;
        let dialing: Promise<unknown> | null = null;
        void runHostUpdate({
            request: () => c.requestHostUpdate(),
            read: async () => {
                const now = clientNow.current;
                if (now) {
                    const read = await Promise.race([now.checkHost().then((v) => ({ connected: true, build: v.hostBuild })), new Promise<null>((r) => setTimeout(() => r(null), 5_000))]).catch(() => null);
                    if (read && (now.state().connected || now.state().compatible === false)) return read;
                }
                if (updateOnly) {
                    dialing ??= reconnectHost().catch(() => false).finally(() => { dialing = null; });
                    await dialing;
                }
                return { connected: false, build: null };
            },
            sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
            now: () => Date.now(),
            onStep: step,
        }, c.state().hostBuild ?? null);
    };
    const hostShown = state?.host ?? boundName;
    // The window's Reconnect (and the update flow's, on an update-only link): a Tynn workstation's starts its reconnect over.
    const reconnectHost = (): Promise<unknown> => {
        if (bound !== null && relayWorkstationOf(bound) !== null) { hostRedial.retryNow(); return Promise.resolve(true); }
        const l = last.current ?? (bound ? { url: bound, label: '' } : null);
        return l ? connectTo(l.url, l.label) : Promise.resolve(false);
    };
    const hostUpdateView: RemoteHostUpdate = {
        step: hostStep,
        ownBuild,
        behind: state ? hostBehind(state, ownBuild) : false,
        offered: hostStep !== null || (state ? hostUpdateOffered(state, ownBuild, updateDismissed) : false),
        host: hostShown,
        start: startHostUpdate,
        dismiss: () => {
            if (hostShown) setUpdateDismissed((d) => (d.includes(hostShown) ? d : [...d, hostShown]));
            if (!hostUpdateRunning(hostStepNow.current)) { hostStepNow.current = null; setHostStep(null); }
        },
    };
    // A remote host's window connects on open, with the token this device holds (no PIN: it was paired before).
    // A Take Over window reads its ticket first (Tynn #529 part A).
    useEffect(() => {
        if (!bound) return;
        // Either form of its hash: as main opened it, or machine-qualified as this window rewrites it (core/take-over-route.ts).
        const takeOverWindow = typeof window !== 'undefined' && takeOverTerminalOf(window.location.hash) !== null;
        if (!takeOverWindow) { void connectTo(bound, ''); return; }
        void (async () => {
            const ticket = await window.genie?.remoteWindows?.takeOverTicket?.().catch(() => null) ?? null;
            if (ticket === null) { setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: 'This Take Over window has no ticket. Press Take over again in the window driving that machine.' })); return; }
            companionTicket.current = ticket;
            void connectTo(bound, '');
        })();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    // A Tynn workstation's window opened without its name (an older opener): Tynn's list names it.
    useEffect(() => {
        const id = bound ? relayWorkstationOf(bound) : null;
        if (id === null || boundName !== null || !net) return;
        void net.workstations().then((list) => { const w = list.ok ? list.workstations.find((x) => x.id === id) : undefined; if (w) setBoundName(w.name); }, () => {});
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    /*
     * A LINK THAT DROPPED, NOT BY DISCONNECT, DIALS AGAIN (beta.61 blocker, step five): the remote host is genie-host's, so
     * a restart of the host's genie-host drops every link; this window dials the same host again, with the token it holds,
     * and drives again (its dial asks for the baton). Not a Tynn workstation's window (it says the drop, with Retry), not a
     * Take Over window (its ticket was used), and not after the host said this device is not paired.
     */
    const dialAgain = useRef<() => Promise<boolean>>(() => Promise.resolve(false));
    dialAgain.current = () => { const l = last.current ?? (bound ? { url: bound, label: '' } : null); return l ? connectTo(l.url, l.label) : Promise.resolve(false); };
    // Why a tailnet host's link ended that this window is dialling again; `null`: it is up, or the form is what helps (Tynn #1763).
    const [returning, setReturning] = useState<string | null>(null);
    const [redial] = useState(() => redialer({
        // Not across what the person typed a moment ago: its answer comes first.
        dial: async () => standing.current?.typed === true ? false : (await dialAgain.current()) || (asksPerson.current ? 'needs-person' as const : false),
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        delay: reconnectDelay,
        onLift: () => setReturning(null),
    }));
    useEffect(() => () => redial.stop(), [redial]);
    // Said with the same draw that shows the connection gone: the form for a host and a PIN is not seen for a moment first (Tynn #1763).
    const lostWithoutTynn = (was: RemoteState, because: string | null): void => {
        if (companionTicket.current !== null) return;
        if (/not paired/i.test(because ?? was.lastRefusal ?? '')) return;
        setReturning(because ?? 'The connection dropped.');
        redial.dropped();
    };
    /*
     * A TYNN WORKSTATION'S CONNECTION THAT DROPPED AFTER IT WAS UP DIALS AGAIN BY ITSELF (Tynn #651): a host that upgraded,
     * quit or restarted is reconnected with no click. It says that the connection was lost and is made again while it dials; past ~5 min it
     * says the last dial's failure, with Retry. A host on an older Genie says so, and is dialled until it has been updated.
     * Not a Take Over window (its ticket was used), not after Disconnect.
     */
    const [hostRedial] = useState(() => hostReconnect({
        dial: async () => {
            const ok = await dialAgain.current();
            return ok ? 'connected' : wayInOver.current ? 'over' : hostHoldNow.current === 'skew' ? 'skew' : tynnSilent.current ? 'unanswered' : 'failed';
        },
        schedule: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        now: () => Date.now(),
        onHold: (hold) => { hostHoldNow.current = hold; setHostHold(hold); },
    }));
    useEffect(() => () => hostRedial.stop(), [hostRedial]);
    // It says why its connection is over: this Genie being signed out must not take that away (Tynn #1587).
    // Taken back only when it is connected again, not while it dials: Tynn's no to that dial may be what signs this Genie out.
    const over = state?.connected === true ? false : hostHold === 'changed' || hostHold === 'ended' || (relayConnect.kind === 'failed' && overForGood(relayConnect.reason)) ? true : null;
    useEffect(() => { if (over !== null) window.genie?.remoteWindows?.connectionOver?.(over); }, [over]);
    // Signed in to Tynn again on this device: a window that was cut off connects without a restart (Tynn #1587).
    onSignedIn.current = () => {
        if (bound === null || relayWorkstationOf(bound) === null) return;
        if (dialsOnSignIn({ failed: relayConnect.kind === 'failed', connected: state?.connected === true, dialling: hostHoldNow.current !== null, left: leaving.current, takeOver: companionTicket.current !== null })) hostRedial.retryNow();
    };
    const hostSkewed = (build: string | null, reason: string): void => {
        const view: RelayConnect = { kind: 'failed', step: 'host', reason, skew: { host: build, client: clientBuild.current } };
        setRelayConnect(view);
        setSkewView(view);
        setState((s) => ({ ...(s ?? EMPTY_REMOTE), lastRefusal: null }));
        if (companionTicket.current === null) hostRedial.skewed();
    };
    const lostOverTynn = (was: RemoteState, because: string | null): void => {
        // A call it refused as not a bridge method, after the welcome: the same skew (remote-bridge.ts `minBuild`).
        if (was.skew) { hostSkewed(was.skew.build, 'that machine runs an older Genie'); return; }
        const why = because ?? was.lastRefusal ?? 'The connection dropped.';
        setRelayConnect(connectEnded(why));
        if (companionTicket.current !== null) return;
        // Tynn's no may be a changed role: asked once for a new way in (Tynn #1587). Over for good is said; anything else is dialled again.
        if (why === NOT_ALLOWED) { hostRedial.accessChanged(); return; }
        if (overForGood(why)) return;
        if (lineLost(why)) { hostRedial.dropped(); return; }
        setEndedWith(why);
        hostRedial.ended();
    };
    // That it restarts is known while this window has it updated (Tynn #1736); a lost line alone does not say so.
    const restarts = hostUpdateRunning(hostStep) || upgrade?.kind === 'installing' || upgrade?.kind === 'reconnecting';
    // A share-link guest waiting for the machine's person to let it in says so (Tynn #731).
    // One function per connection: the button starts over with each (AgentMailButton).
    const agentMail = useMemo<AskAgentMail | undefined>(() => (visiting !== null && net?.agentMail ? (change) => net.agentMail!(visiting, change) : undefined), [visiting]); // eslint-disable-line react-hooks/exhaustive-deps
    const asked = withAsking(relayConnect, state?.pairing);
    const shownRelayConnect: RelayConnect = hostHold === 'lost' ? { kind: 'reconnecting', restarts } : hostHold === 'skew' && skewView ? skewView
        : hostHold === 'ended' && endedWith !== null ? endedView(endedWith, asked)
        : hostHold === 'changed' && asked.kind === 'working' && asked.asking !== true ? { kind: 'reconnecting', because: 'access', step: asked.step } : asked;
    return {
        client,
        state,
        remembered,
        connect: connectWith,
        disconnect: () => { const left = last.current?.url ?? bound; leaving.current = true; hostRedial.cancel(); redial.cancel(); standBy(false); if (bound !== null && relayWorkstationOf(bound) !== null) setRelayConnect(YOU_LEFT); if (left !== null) link?.leave?.(left); setClient(null); setState(null); setVisiting(null); },
        known,
        bound,
        boundEntered: bound === null ? null : hosts?.entered(bound) ?? bound,
        // The link dropped (Genie 1's remote.reconnect): the same host again, with the token this device holds.
        // A Tynn workstation's Retry starts its reconnect over (Tynn #651): a skew found then keeps dialling until it is updated.
        reconnect: () => { void reconnectHost(); },
        // "Reconnect to studio" goes to studio, whatever was dialled since (Tynn #1736).
        returnTo: () => { if (returnsTo) last.current = { url: returnsTo.url, label: returnsTo.label }; void reconnectHost(); },
        returning,
        returnsTo: returnsTo?.host ?? null,
        restarts,
        lockedOut,
        upgrade,
        upgradeHost: startUpgrade,
        hostUpdate: hostUpdateView,
        forget: (url: string) => { givenUp.current.add(url); hosts?.forget(url); setKnown(hosts?.list() ?? []); showRemembered(); },
        tynnWorkstations,
        reloadTynnWorkstations,
        recheckTynnWorkstations,
        tynnRefresh,
        boundName,
        relayConnect: shownRelayConnect,
        // Take control (Tynn #529): from nobody, or from whoever drives — the host says no only to a guest asking the owner.
        takeControl: async () => client?.takeBaton({ force: true }),
        // The machine this window drives, for its Take Over windows (Tynn #529 part A).
        url: last.current?.url ?? bound,
        // The machine `client` reads, whatever is being dialled now.
        shownAt: client === null ? bound : clientAt,
        clearRefusal: () => client?.clearRefusal(),
        // Let in through Tynn, and its channel cannot be asked for a moment yet: the button stands already (Tynn #1737).
        agentMail: agentMail ?? (net?.agentMail && state?.connected === true && companionTicket.current === null && clientAt !== null && relayWorkstationOf(clientAt) !== null ? null : undefined),
    };
}

/** An out-of-date host, as the window offers its update (Tynn #1108). */
interface RemoteHostUpdate {
    readonly step: HostUpdateStep | null;
    /** This window's own Genie build, the one the host is compared with. */
    readonly ownBuild: string | null;
    readonly behind: boolean;
    /** The prompt is shown: offered to the owner on connection, or an update is running or has a result. */
    readonly offered: boolean;
    readonly host: string | null;
    readonly start: () => void;
    readonly dismiss: () => void;
}

/** Every agent's row, Genie's own too: its Stop is over by its row, as the others' are (Tynn #1771). */
function useRosterRows({ agents, osAgent }: Pick<GenieSnapshot, 'agents' | 'osAgent'>) { return useMemo(() => (osAgent ? [...agents, osAgent] : agents), [agents, osAgent]); }

/** Where the chat's remembered tabs are kept between launches. */
const THREADS_KEY = 'genie.chat.threads';

const EMPTY_REMOTE: RemoteState = { connected: false, host: null, isOwner: false, workspaceId: null, driver: null, driving: false, locked: false, lastRefusal: null, token: null };

/** What main's `genie:action` carries to the window. */
type BridgeAction = Parameters<Parameters<NonNullable<GenieBridge['onAction']>>[0]>[0];

/**
 * THE DRIFT WATCHER'S ALARM (core/toolchain-alerts.ts): the toolchain probe's statuses arrive with the feature data; a
 * tool newly under its security floor raises the `ghsecurity` alert once — the sound and notification the person set
 * for "a security alert" — the moment the probe reports it, not when Settings is next opened.
 */
function useToolchainSecurityAlerts(tools: readonly ToolStatus[] | null, raise: Raise): void {
    const prev = useRef<readonly ToolStatus[] | null>(null);
    useEffect(() => {
        if (tools === null) return;
        for (const alert of toolchainSecurityAlerts(prev.current, tools)) {
            raise({ toast: toastFor(alert), sound: alert.kind, key: `tool:${alert.detail}`, needs: true, still: () => toolchainSecurityAlerts(null, prev.current ?? []).some((a) => a.detail === alert.detail) });
        }
        prev.current = tools;
    }, [tools, raise]);
}

export interface AppProps {
    /** Injected by tests and by the live check. The real app reads `window.genie`. */
    bridge?: GenieBridge | undefined;
}

/**
 * THE ENTRY DECISION (§6.8). Served over http at `/mobile` with no preload bridge, this renderer is a
 * phone's shell; loaded from disk by the window (or handed a bridge by a test), it is the desktop.
 * Decided once, from the page's own location — not from anything the host says.
 */
export function App({ bridge }: AppProps) {
    const [entry] = useState<MobileEntry>(() =>
        typeof window === 'undefined' ? { kind: 'desktop' } : mobileEntry(window.location, (bridge ?? window.genie) !== undefined),
    );
    // What is written in a question is kept on this device, whichever app this is (Tynn #1250).
    useEffect(() => { const device = deviceAnswers(); if (device) void keepAnswersWith(device).catch((error: unknown) => { console.warn('[genie] what was written in questions could not be read:', error); }); }, []);
    // And what is typed in a form (Tynn #1287).
    useEffect(() => { const device = deviceForms(); if (device) void keepFormsWith(device).catch((error: unknown) => { console.warn('[genie] what was typed in forms could not be read:', error); }); }, []);
    // What is typed in a file and not saved too (Tynn #1360), before a panel is there to take it.
    useLayoutEffect(() => { keepFilesWith(deviceFiles()); }, []);
    // A request that has just come up is not answered by the second half of a press on the last one (Tynn #1332).
    const [hold] = useState(() => new ApprovalHold());
    return <ApprovalHoldContext.Provider value={hold}>{entry.kind === 'mobile' ? <MobileApp entry={entry} /> : <DesktopApp bridge={bridge} />}</ApprovalHoldContext.Provider>;
}

/**
 * THE PHONE'S CONNECTION (genie#1346). A phone says hello as `mobile` (the snapshot and the agents it watches, never
 * terminal bytes) and keeps its agent windows ACROSS connections, so a socket that drops — the phone slept, it changed
 * networks — is dialed again with its token and resumes from a cursor. Backoff between tries; at once when the phone comes
 * back online or to the front. The baton is asked for after EVERY welcome (a new connection holds none). Only the host
 * saying this device is not paired (removed in Settings, expired) forgets the token and shows the pairing form.
 */
function useMobileRemote(entry: Extract<MobileEntry, { kind: 'mobile' }>) {
    const windows = useRef(new AgentWindows()).current;
    const tokens = useMemo(() => (typeof window === 'undefined' ? null : rememberedTokens(window.localStorage)), []);
    const [client, setClient] = useState<RemoteClient | null>(null);
    const [state, setState] = useState<RemoteState | null>(null);
    const [refusal, setRefusal] = useState<string | null>(null);
    const [everConnected, setEverConnected] = useState(false);
    /** That machine is locked (Tynn #1351): shown until it lets this phone in, over every try. */
    const [lockedOut, setLockedOut] = useState<LockedOut | null>(null);
    useEffect(() => { setLockedOut((before) => lockedOutAfter(before, state)); }, [state]);
    /** This phone just paired with a PIN (not a token redial): it is shown how to keep Genie (Tynn #752). */
    const [pairedWithPin, setPairedWithPin] = useState(false);
    const current = useRef<RemoteClient | null>(null);
    const attempt = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const userClosed = useRef(false);

    const tokenNow = (): string | null => tokens?.tokenFor(entry.socketUrl) ?? null;
    const dial = (auth: AuthRequest): void => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null; }
        userClosed.current = false;
        current.current?.close();
        const next = connectRemote(webSocketTransport(entry.socketUrl), auth, auth.label ?? 'phone', { profile: 'mobile', windows });
        current.current = next;
        setClient(next);
        setState(next.state());
        // A connection that was UP and dropped dials again — unless the host said this device is not paired any more.
        let up = false;
        next.onState((s) => {
            if (current.current !== next) return;
            setState(s);
            if (s.connected) { up = true; return; }
            if (!up) return;
            up = false;
            if (s.lastRefusal && /not paired/i.test(s.lastRefusal)) { tokens?.forget(entry.socketUrl); setRefusal(s.lastRefusal); setEverConnected(false); return; }
            redialSoon();
        });
        void next.ready.then((r) => {
            if (current.current !== next) return;
            if (r.ok) {
                attempt.current = 0;
                setRefusal(null);
                setEverConnected(true);
                const t = next.state().token;
                if (t) tokens?.remember(entry.socketUrl, t);
                if (auth.kind === 'pin') setPairedWithPin(true);
                void next.takeBaton();
                return;
            }
            if (/not paired/i.test(r.reason)) { setRefusal(r.reason); tokens?.forget(entry.socketUrl); setEverConnected(false); return; }
            // A redial that did not get through (the host is restarting, the network is not back): try again, backing off.
            if (auth.kind === 'token') redialSoon();
            else setRefusal(r.reason);
        });
    };
    const redialSoon = (now = false): void => {
        const token = tokenNow();
        if (!token || userClosed.current || timer.current) return;
        const wait = now ? 0 : reconnectDelay(attempt.current);
        attempt.current += 1;
        timer.current = setTimeout(() => { timer.current = null; dial({ kind: 'token', token, label: 'phone' }); }, wait);
    };
    // Back online, or back in front: try now rather than wait out the backoff.
    useEffect(() => {
        const now = () => { if (current.current?.state().connected !== true) { if (timer.current) { clearTimeout(timer.current); timer.current = null; } redialSoon(true); } };
        const visible = () => { if (document.visibilityState === 'visible') now(); };
        window.addEventListener('online', now);
        document.addEventListener('visibilitychange', visible);
        return () => { window.removeEventListener('online', now); document.removeEventListener('visibilitychange', visible); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    // On arrival: the QR's PIN, or the token this phone already holds.
    const dialed = useRef(false);
    useEffect(() => {
        if (dialed.current) return;
        dialed.current = true;
        const token = tokenNow();
        if (entry.pin !== null) {
            // Named for the desktop's "Pair this device?" (q_8c07b142): the phone's model, not "phone".
            dial({ kind: 'pin', code: entry.pin, label: deviceLabelFromUserAgent(navigator.userAgent) });
            // The PIN is spent once dialed; a reload must not resend it (the token is remembered on welcome).
            window.history.replaceState(null, '', window.location.pathname);
        } else if (token) {
            setEverConnected(true);
            dial({ kind: 'token', token, label: 'phone' });
        }
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const connected = state?.connected === true;
    const phase = mobilePhase({ connected, everConnected, hasToken: tokenNow() !== null, refusal: refusal ?? state?.lastRefusal ?? null, lockedOut: lockedOut !== null });
    return {
        client,
        state,
        phase,
        lockedOut,
        pairedWithPin,
        refusal: refusal ?? state?.lastRefusal ?? null,
        connecting: client !== null && !connected && refusal === null,
        pair: (pin: string, label: string) => { setRefusal(null); dial({ kind: 'pin', code: pin.trim(), label: label || 'phone' }); },
        disconnect: () => { userClosed.current = true; if (timer.current) clearTimeout(timer.current); timer.current = null; current.current?.close(); setEverConnected(false); setClient(null); setState(null); },
    };
}

/** The phone was shown how to keep Genie (Tynn #752). */
const KEPT_KEY = 'genie.mobile.kept';

/** A photo for the chat: drawn at most 2048 px on its longest side as a JPEG — what a provider takes, a fraction of the bytes. */
async function photoForChat(file: File): Promise<Attachment> {
    const raw = async (): Promise<Attachment> => ({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
    if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) || typeof createImageBitmap !== 'function') return raw();
    try {
        const bitmap = await createImageBitmap(file);
        const size = fitWithin(bitmap.width, bitmap.height, 2048);
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size.width, size.height);
        bitmap.close();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
        if (!blob) return raw();
        const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
        return { name: `${base}.jpg`, type: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) };
    } catch {
        return raw();
    }
}

/**
 * THE PHONE (§6.8; the owner, 2026-10-30): the workspace selector, the workstation dashboard, an agent's chat with its live
 * stream and the photos/files you attach, and a workspace's files to browse, preview and upload into. Every screen rides
 * the hash, so the phone's back button works. Answers take the Deck's own routing.
 */
function MobileApp({ entry }: { entry: Extract<MobileEntry, { kind: 'mobile' }> }) {
    const remote = useMobileRemote(entry);
    // THE INSTALLABLE APP (genie#1346): the app-shell worker, where the page is a secure context (HTTPS on the tailnet name).
    useEffect(() => {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return;
        void navigator.serviceWorker.register('/mobile/sw.js', { scope: '/mobile' }).catch(() => {});
    }, []);
    const connected = remote.state?.connected === true;
    // While it reconnects the last screen stays up, drawn from the last connection's data.
    const lastBridge = useRef<GenieBridge | undefined>(undefined);
    if (connected && remote.client) lastBridge.current = remote.client.bridge;
    const bridge = lastBridge.current;
    // Without what the person has just answered here (Tynn #1255).
    const { snapshot, refused: refusedAnswer, send: sendAnswer } = useSentAnswers(useSnapshot(bridge));
    // What waits on the person, and a question that left while they were writing in it (Tynn #1250).
    const deckItems = useWithLeftAnswers(snapshot.deckItems);
    const [inFlight, setInFlight] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    // An answer to an agent the person stopped is kept (Tynn #1771): said here until it is put away, or the agent runs.
    const [answerKept, setAnswerKept] = useState<{ agentId: string; name: string | null } | null>(null);
    const stoppedByYou = (id: string): boolean => stoppedByYouIn(snapshot, id);
    const [hash, setHash] = useState(() => (typeof window === 'undefined' ? '' : window.location.hash));
    useEffect(() => {
        const onHash = () => setHash(window.location.hash);
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);
    const view = mobileView(hash);
    /** The agent asked for a council from its page (Tynn #867): the ask is in its box as it opens, once. */
    const councilAsk = useAskOnce();
    const go = (next: Parameters<typeof mobileHash>[0]) => { window.location.hash = mobileHash(next); };
    const agentId = visibleAgentSubject(snapshot, view.kind === 'agent' ? view.agentId : null);
    const { detail, problem: detailProblem } = useAgentDetail(bridge, agentId);
    useHostSays({ rows: useRosterRows(snapshot) }, [detail]);
    // The messages from before the rows a phone is sent, a small page at a time (Tynn #1254).
    const older = usePhoneOlder(bridge ?? null, detail);
    // A tool row's whole output, from the host, as the desktop Stream asks for it — one function per agent, so rows keep theirs.
    const toolOutput = useMemo(() => (bridge && agentId !== null ? (toolCallId: string) => bridge.agents.toolOutput(agentId, toolCallId) : undefined), [bridge, agentId]);
    // A sent image's thumbnail, from the host (Tynn #642), as the desktop reads it: one function per agent.
    const attachment = useMemo(() => (bridge && agentId !== null ? (attachmentId: string) => bridge.agents.attachment(agentId, attachmentId) : undefined), [bridge, agentId]);
    const [sending, setSending] = useState(false);
    // What this page sent and the host's rows do not have yet (Tynn #1718): it outlives the agent's page.
    // And on this phone, so a page loaded again has it still.
    const { sends: phoneSends } = useUnsent(entry.socketUrl);
    useGoneAgents({ bridge: connected ? bridge ?? null : null, snapshot, sends: phoneSends, kept: [] });
    const weigh = useWeighBy(bridge?.councils);
    // What is pinned (Tynn #1611). Its own page and the count that leads there have it; the chat does not, so a message has no pin here.
    const pinned = usePins(bridge?.pins);
    // KEEP IT (Tynn #752): once, after a PIN pairing, unless the page already runs from the home screen.
    const [kept, setKept] = useState(() => { try { return window.localStorage.getItem(KEPT_KEY) === '1'; } catch { return false; } });
    const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as { standalone?: boolean }).standalone === true);
    const keep = offerKeep({ pairedWithPin: remote.pairedWithPin, standalone, dismissed: kept })
        ? { address: `${window.location.origin}${MOBILE_PATH}`, platform: phonePlatform(navigator.userAgent), onDone: () => { setKept(true); try { window.localStorage.setItem(KEPT_KEY, '1'); } catch { /* storage unavailable: it shows again next pairing */ } } }
        : null;

    if (remote.phase === 'pair') {
        return <MobilePair host={window.location.host} refusal={remote.refusal} connecting={remote.connecting} waiting={remote.state?.pairing ?? null} onConnect={({ pin, label }) => remote.pair(pin, label)} />;
    }
    if (remote.phase === 'locked' && remote.lockedOut) return <MobileLocked lockedOut={remote.lockedOut} />;
    // A phone that holds its token — reopened from the home screen, or back from sleep — dials; it is never asked for a PIN.
    if (!bridge) return <MobileConnecting host={window.location.hostname} />;
    const reconnecting = remote.phase === 'reconnecting';
    const host = remote.state?.host ?? window.location.host;
    // What a phone that may only look says on every page (Tynn #1265).
    const look = onlyLook(remote.state);
    const lookWords = look === null ? null : onlyLookWords(look, host);
    // The phone's Start is the one restart too (genie#1238).
    const startIt = (id: string) => bridge.agents.restart(id, 'graceful');
    const answerWaits = answerKept !== null && stoppedByYou(answerKept.agentId) ? {
        ...answerKept, onClose: () => setAnswerKept(null), ...(look === null ? { onStart: () => startIt(answerKept.agentId) } : {}),
    } : null;
    const answer = (item: DeckItem, optionId: string, answerNote?: string): unknown => {
        setNote(null);
        const deployment = optionId === DEPLOY_NOTICE_OPEN ? deployNoticeAt(item) : null;
        if (deployment) go({ kind: 'deployment', workspaceId: deployment.workspaceId, ...(deployment.placeId === null ? {} : { placeId: deployment.placeId }) });
        const route = deckAnswerRoute(item, optionId, answerNote ?? '');
        switch (route.kind) {
            case 'copy':
                void copyText(route.text).then((copied) => { if (!copied) setNote('Copy failed'); });
                return;
            case 'refused':
                setNote(route.reason);
                return;
            case 'provider':
                sendAnswer(item, answerNote ?? '', bridge.answerApproval(route.agentId, optionId, route.note, route.request ?? null).then((r) => (r.ok ? null : { reason: refusalWords(r), ...(r.waiting ? { next: r.waiting } : {}) }), (error: unknown) => (error as Error).message));
                return;
            case 'feature': {
                // The host's own work: the button that asked shows it, and why not (Tynn #1616).
                if (item.press?.option === optionId) return bridge.features.act({ kind: 'deck.answer', item, optionId });
                const answered = bridge.features.act({ kind: 'deck.answer', item, optionId, ...(answerNote ? { note: answerNote } : {}) }).then(() => null, (error: unknown) => (error as Error).message);
                // An approval leaves on the press, and says itself why it came back (Tynn #1255); anything else says it is going.
                if (item.source === 'agent-question') { sendAnswer(item, answerNote ?? '', answered); return; }
                setInFlight(optionId);
                void answered.then((reason) => { if (reason !== null) setNote(reason); setInFlight(null); });
                return;
            }
        }
    };
    // A QUESTION FORM answered on the phone (Tynn #652): the desktop Deck's own call, and its refusal said in words.
    const answerForm = (item: DeckItem, selections: string[][], notes: string[], images?: readonly QuestionImageDraft[]): void => {
        setNote(null);
        setInFlight(item.id);
        const went = answerGoing(item.id);
        void answerDeckForm(bridge.features, item, selections, notes, images)
            .then(() => { went(true); if (item.agentId !== null && stoppedByYou(item.agentId)) setAnswerKept({ agentId: item.agentId, name: item.agentName }); }, (error: unknown) => { went(false); throw error; })
            .catch((error: unknown) => setNote((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')))
            .finally(() => setInFlight(null));
    };
    // What was written in a question no longer asked, to its agent as a message (Tynn #1250).
    const tellAgent = (item: DeckItem, text: string): void => {
        if (item.agentId === null) return;
        setNote(null);
        const went = answerGoing(item.id);
        void bridge.features.act({ kind: 'inbox.send', to: item.agentId, text }).then(() => went(true), (error: unknown) => { went(false); setNote((error as Error).message); });
    };
    const agentList = { rows: snapshot.workspaces === null ? null : snapshot.agents.filter((a) => !snapshot.workspaces?.some((w) => w.id === a.workspaceId && w.asleep === true)), onOpen: (id: string) => go({ kind: 'agent', agentId: id }) };

    // Another computer has control (Tynn #1728): said in plain words, with the button that takes it.
    const takeControl = async () => { const r = await remote.client?.takeBaton({ force: true }); setNote(!r || r.ok ? null : r.reason); return r; };
    const control: PhoneControl | null = remote.state?.needsBaton === true && !remote.state.driving && remote.state.lastRefusal
        ? { refusal: remote.state.lastRefusal, driver: remote.state.driver, onTakeControl: () => { void takeControl(); }, onDismiss: () => { setNote(null); remote.client?.clearRefusal(); } } : null;

    // ONE AGENT: its panels (the agents, its chat, its work), what it waits on you for, and a composer that takes photos.
    // Back is the browser's back.
    if (agentId !== null) {
        return (
            <OnlyLookProvider reason={lookWords}><WeighContext.Provider value={weigh}><TakeControlContext.Provider value={takeControl}>
            <MobileAgent
                key={agentId}
                detail={detail}
                coming={comingOf(snapshot, agentId)}
                agents={agentList}
                workspaces={snapshot.workspaces}
                onAnswerForm={answerForm}
                onTell={tellAgent}
                loadToolOutput={toolOutput}
                loadAttachment={attachment}
                onOpenDeployment={bridge.deploy ? (placeId) => { const of = snapshot.agents.find((a) => a.id === agentId)?.workspaceId; if (of) go({ kind: 'deployment', workspaceId: of, placeId }); } : undefined}
                older={older}
                readProblem={detailProblem}
                sending={sending}
                reconnecting={reconnecting}
                draft={councilAsk.draftFor(agentId)}
                onDraftTaken={councilAsk.taken}
                needs={(deckItems ?? []).filter((i) => i.agentId === agentId)}
                refusedAnswer={refusedAnswer}
                answering={inFlight}
                onAnswer={answer}
                sendRefusal={note === control?.refusal ? null : note}
                control={control}
                kept={answerWaits?.agentId === agentId ? answerWaits : null}
                onBack={() => { window.history.back(); }}
                sends={phoneSends}
                onSend={(text, files, sendId) => {
                    setSending(true);
                    // What became of it: the page keeps the words and files of a send that did not go (Tynn #1159).
                    return Promise.all(files.map(photoForChat))
                        .then((attachments) => bridge.prompt(agentId, text, attachments.length > 0 ? attachments : undefined, sendId))
                        .then((r): ChatSendOutcome => {
                            if (r.ok) return { kind: 'sent' };
                            // A hold is no refusal: the page says it as progress, and what to do about the message.
                            if (r.held && r.reason) return { kind: 'failed', reason: r.reason, held: true };
                            // Said on the message itself, which stays in the chat (Tynn #1718).
                            return { kind: 'failed', reason: r.reason ?? `${detail?.agent.name ?? 'The agent'} is not running; nothing was sent`, ...(r.lost ? { unknown: true as const } : {}) };
                        }, (error: unknown): ChatSendOutcome => ({ kind: 'failed', reason: (error as Error).message, ...(answerLost(error) ? { unknown: true as const } : {}) }))
                        .finally(() => setSending(false));
                }}
                onStart={() => startIt(agentId)}
                onFixStart={(fix) => fixStart(agentId, fix, phoneStartFixes(bridge, host))}
                onRenewTynnKey={renewKeyDoor(remote.state, bridge.agents.renewTynnKey, agentId)}
                onSettleSync={settleSyncDoor(remote.state, bridge.agents.settleTynnSync, agentId)}
                onDecideSync={decideSyncDoor(remote.state, bridge.agents.settleTynnSync, agentId)}
                tynnOwnersOnly={ownersOnlyThere(remote.state)}
                hostName={host}
                fullControl={!remote.state || hasFullControl(remote.state)}
                readOnly={look !== null}
                onResumeLimit={() => bridge!.resumeLimit(agentId)}
            />
            </TakeControlContext.Provider></WeighContext.Provider></OnlyLookProvider>
        );
    }
    if (view.kind === 'councils') {
        return <OnlyLookProvider reason={lookWords}><MobileCouncils bridge={bridge.councils} council={view.council} proposal={view.ref} onNavigate={(route) => go(councilsOnPhone(route))} onAsk={(id) => { councilAsk.ask(id); go({ kind: 'agent', agentId: id }); }} onLeave={() => go({ kind: 'home', workspaceId: null })} /></OnlyLookProvider>;
    }
    if (view.kind === 'pinned') {
        return <OnlyLookProvider reason={lookWords}><PinsContext.Provider value={pinned}><MobilePinned workspaces={snapshot.workspaces} reconnecting={reconnecting} onBack={() => { window.history.back(); }} /></PinsContext.Provider></OnlyLookProvider>;
    }
    if (view.kind === 'deployment') {
        const ws = snapshot.workspaces?.find((w) => w.id === view.workspaceId);
        const whom = chatSubjectInScope(null, { kind: 'workspace', workspaceId: view.workspaceId, readonly: false }, snapshot.agents, snapshot.workspaces), helper = snapshot.agents.find((a) => a.id === whom);
        return (
            <OnlyLookProvider reason={lookWords}><MobileDeployment workspaceName={ws?.name ?? view.workspaceId} reconnecting={reconnecting} onBack={() => { window.history.back(); }}>
                <DeployTab bridge={bridge.deploy} workspaceId={view.workspaceId} open={view.placeId === undefined ? undefined : { placeId: view.placeId, seq: 0 }} touch
                    ask={helper && lookWords === null ? { name: helper.name, run: (text) => { councilAsk.ask(helper.id, text); go({ kind: 'agent', agentId: helper.id }); } } : undefined} />
            </MobileDeployment></OnlyLookProvider>
        );
    }
    if (view.kind === 'compliance') {
        const ws = snapshot.workspaces?.find((w) => w.id === view.workspaceId);
        const only = remote.state?.readonly === true ? 'This link only reads.' : remote.state?.viewOnly === true ? 'This phone only watches.' : look === 'locked' ? 'Changes to this machine are blocked.' : null;
        return (
            <OnlyLookProvider reason={lookWords}><MobileCompliance workspaceName={ws?.name ?? view.workspaceId} reconnecting={reconnecting} onBack={() => { window.history.back(); }}>
                <ComplianceBody bridge={bridge.compliance} workspaceId={view.workspaceId} readOnly={only} touch onOpenFile={(path) => go({ kind: 'files', workspaceId: view.workspaceId, path, file: true })}
                    waiting={waitingHere(snapshot.deckItems, view.workspaceId)}
                    onAnswerWaiting={remote.state && hasFullControl(remote.state) ? (item, optionId) => answerWaiting(bridge.features, item, optionId) : undefined} />
            </MobileCompliance></OnlyLookProvider>
        );
    }
    if (view.kind === 'files') {
        const ws = snapshot.workspaces?.find((w) => w.id === view.workspaceId);
        return <OnlyLookProvider reason={lookWords}><MobileFilesScreen bridge={bridge} workspaceId={view.workspaceId} workspaceName={ws?.name ?? view.workspaceId} path={view.path} file={view.file === true} go={go} /></OnlyLookProvider>;
    }
    return (
        <OnlyLookProvider reason={lookWords}><WeighContext.Provider value={weigh}><PinsContext.Provider value={pinned}>
        <MobileShell
            host={host}
            locked={remote.state?.locked ?? false}
            refusal={note ?? remote.refusal}
            control={control}
            kept={answerWaits}
            reconnecting={reconnecting}
            keep={keep}
            items={deckItems}
            answering={inFlight}
            refusedAnswer={refusedAnswer}
            onAnswer={answer}
            onAnswerForm={answerForm}
            onTell={tellAgent}
            onDisconnect={remote.disconnect}
            workspaces={snapshot.workspaces}
            selectedWorkspace={view.kind === 'home' ? view.workspaceId : null}
            onSelectWorkspace={(workspaceId) => { window.history.replaceState(null, '', `${window.location.pathname}${mobileHash({ kind: 'home', workspaceId })}`); setHash(window.location.hash); }}
            onOpenDeployment={(workspaceId) => go({ kind: 'deployment', workspaceId })}
            onOpenCompliance={(workspaceId) => go({ kind: 'compliance', workspaceId })}
            onOpenFiles={(workspaceId) => go({ kind: 'files', workspaceId, path: '' })}
            onOpenCouncils={(route) => go(councilsOnPhone(route))}
            onOpenPinned={() => go({ kind: 'pinned' })}
            agents={{
                rows: snapshot.workspaces === null ? null : snapshot.agents,
                onOpen: agentList.onOpen,
            }}
        />
        </PinsContext.Provider></WeighContext.Provider></OnlyLookProvider>
    );
}

/** A WORKSPACE'S FILES on the phone: a folder through the host's files host, a file previewed by kind, uploads into the folder. */
function MobileFilesScreen({ bridge, workspaceId, workspaceName, path, file, go }: { bridge: GenieBridge; workspaceId: string; workspaceName: string; path: string; file: boolean; go: (view: Parameters<typeof mobileHash>[0]) => void }) {
    const [entries, setEntries] = useState<readonly TreeNode[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<MobilePreview | null>(null);
    const [uploading, setUploading] = useState<string | false>(false);
    const [outcome, setOutcome] = useState<string | null>(null);
    const [reload, setReload] = useState(0);
    const looking = useOnlyLook() !== null;
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

    useEffect(() => {
        if (file) return;
        let live = true;
        setEntries(null);
        setError(null);
        const children = bridge.files.children;
        if (!children) { setError('This host does not offer its files.'); setEntries([]); return; }
        children(workspaceId, path).then((list) => {
            if (!live) return;
            if (list === null) { setError(`${path || workspaceName} cannot be read.`); setEntries([]); }
            else setEntries(list);
        }, (e: unknown) => { if (live) { setError((e as Error).message); setEntries([]); } });
        return () => { live = false; };
    }, [bridge, workspaceId, path, file, reload, workspaceName]);

    useEffect(() => {
        if (!file) return;
        let live = true;
        let url: string | null = null;
        setPreview(null);
        const kind = previewKind(path);
        if (kind === 'markdown' || kind === 'text') {
            bridge.files.open(workspaceId, path).then((r) => {
                if (!live) return;
                setPreview(r.ok ? { kind, text: r.text } : { kind: 'error', reason: r.error });
            }, (e: unknown) => { if (live) setPreview({ kind: 'error', reason: (e as Error).message }); });
        } else {
            const media = bridge.files.readMedia;
            if (!media) setPreview({ kind: 'error', reason: 'This host does not send files’ bytes.' });
            else media(workspaceId, path).then((r) => {
                if (!live) return;
                if (!r.ok) { setPreview({ kind: 'error', reason: r.error }); return; }
                const bytes = fromBase64(r.base64) ?? new Uint8Array(0);
                url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: previewMime(path) }));
                setPreview(kind === 'image' ? { kind: 'image', url } : kind === 'pdf' ? { kind: 'pdf', url } : { kind: 'other', url });
            }, (e: unknown) => { if (live) setPreview({ kind: 'error', reason: (e as Error).message }); });
        }
        return () => { live = false; if (url) URL.revokeObjectURL(url); };
    }, [bridge, workspaceId, path, file]);

    if (file) return <MobileFileView path={path} preview={preview} onBack={() => { window.history.back(); }} />;
    return (
        <MobileFiles
            workspaceName={workspaceName}
            path={path}
            entries={entries}
            error={error}
            onBack={() => go({ kind: 'home', workspaceId })}
            onUp={() => go({ kind: 'files', workspaceId, path: parent })}
            onOpen={(entry) => go(entry.type === 'folder' ? { kind: 'files', workspaceId, path: entry.id } : { kind: 'files', workspaceId, path: entry.id, file: true })}
            uploading={uploading}
            outcome={outcome}
            onUpload={looking ? undefined : (files) => {
                const upload = bridge.files.upload;
                if (!upload) { setOutcome('This host does not take uploads.'); return; }
                setOutcome(null);
                void (async () => {
                    const done: string[] = [];
                    for (const f of files) {
                        setUploading(`Sending ${f.name}…`);
                        const r = await upload(workspaceId, path, f.name, new Uint8Array(await f.arrayBuffer()), (sent, total) => setUploading(`Sending ${f.name} — ${Math.round((sent / total) * 100)}%`));
                        if (!r.ok) { setUploading(false); setOutcome(`${f.name} was not uploaded: ${r.reason}`); setReload((n) => n + 1); return; }
                        done.push(r.path);
                    }
                    setUploading(false);
                    setOutcome(`Uploaded ${done.join(', ')}`);
                    setReload((n) => n + 1);
                })().catch((e: unknown) => { setUploading(false); setOutcome((e as Error).message); });
            }}
        />
    );
}

function DesktopApp({ bridge }: AppProps) {
    // The hash holds the ADDRESS (genie://{workstation}/{workspace-slug}/{tab}, core/address.ts, Tynn #831); the app
    // works in internal routes. Derived on every render, so an address resolves as soon as the snapshot can name it.
    const [address, writeAddress] = useRoute();
    const remote = useRemote();
    // The page of a connection that ended for want of a sign-in HERE starts it (Tynn #1654).
    const signInHere = useOwnTynnSignIn(ownWindowBridge(), remote.bound !== null && remote.state?.connected !== true && asksSignIn(remote.relayConnect), { open: (url) => { window.open(url, '_blank', 'noopener'); }, connect: remote.reconnect });
    // This window may only look at the machine it shows (Tynn #1265): the pages take it from Shell, what is over them from here.
    const look = onlyLook(remote.state);
    const lookWords = look === null ? null : onlyLookWords(look, remote.state?.host ?? null);
    useEffect(() => { probeRemote(remote.client); }, [remote.client]);
    // A REMOTE WINDOW ASKED TO RECONNECT (genie#1278, M0 finding 2): its connection dropped and the person pressed Open, so
    // main asks it to connect again — with a grant minted now, under the account signed in now — instead of only focusing.
    const reconnectNow = useRef(remote.reconnect);
    reconnectNow.current = remote.reconnect;
    // Main brings this window up and asks it to reconnect; whether its link is up is this window's own to know (Tynn #941).
    const remoteConnectedNow = useRef(false);
    remoteConnectedNow.current = remote.state?.connected === true;
    useEffect(() => (typeof window === 'undefined' ? undefined : window.genie?.remoteWindows?.onReconnectAsked?.(() => { if (remoteConnectedNow.current) return; reconnectNow.current(); })), []);
    // The window's own bridge goes through `pageBridge`: an agent's detail crosses the preload as a patch and is rebuilt here.
    // A window BOUND to another host reads that host's Genie, and nothing of this machine's while it connects (window-address.ts).
    // This window's own bridge (its preload): what is the WINDOW's, whichever machine it reads — its buttons (Tynn #726).
    const ownBridge = bridge ?? (typeof window === 'undefined' || window.genie === undefined ? undefined : pageBridge(window.genie));
    const resolvedBridge = windowBridge({ bound: remote.bound, connected: remote.state?.connected === true, remote: remote.client?.bridge ?? null,
        local: ownBridge });
    // What is written in a host's questions is that host's: another one's questions are not these gone (kept-answers.ts).
    // By its name: they are kept on disk under it.
    const answersAt = resolvedBridge === ownBridge ? '' : remote.state?.host ?? 'another host';
    useLayoutEffect(() => { answersOf(answersAt); formsOf(answersAt); }, [answersAt]);
    // Which computer it shows, by its address: two can have one name (Tynn #1438). '' is this one.
    const shownAt = resolvedBridge === ownBridge ? '' : remote.shownAt ?? 'another host';
    // What is typed in its files belongs to that computer.
    useLayoutEffect(() => { filesOf(shownAt); }, [shownAt]);
    const local = resolvedBridge?.localProtocol;
    const localState = useSyncExternalStore(local?.onState ?? noLocalSubscription, local?.state ?? noLocalState, local?.state ?? noLocalState);
    const localRevision = localState?.revision ?? 0;
    /**
     * The Tynn tab's host, ONE object per bridge (genie#1295 B4). Built inline it was a new object on every render of this
     * window, and the tab keys its read and its live subscription on it: every render re-read the whole board and signed
     * a new socket (the B4 end-to-end run on omarchy-test: 10 whole-board re-reads and 8 channel signatures for one tab).
     */
    const tynnThere = resolvedBridge === ownBridge ? null : remote.state;
    const tynnUseThere = tynnThere === null ? null : tynnUse(tynnThere);
    const tynnBoardHost = useMemo(() => tynnDoor(tynnThere, tynnBoardHostOf(resolvedBridge)), [resolvedBridge, tynnUseThere, tynnThere?.protocol]);
    /** The Tynn tab's Issues host (genie#1295 I1), one per bridge for the same reason. */
    const tynnIssuesHost = useMemo(() => tynnDoor(tynnThere, tynnIssuesHostOf(resolvedBridge)), [resolvedBridge, tynnUseThere, tynnThere?.protocol]);
    /** Why this window has no Tynn of the computer it shows: its tab, its projects and a workspace from one are the owner's. */
    const tynnClosed = tynnClosedFor(tynnThere);
    /**
     * THE ONE RESTART (genie#1238): every Start and Restart in this window — the Agent view's header, the Dashboard's
     * broken row and lane, the chat — calls this, and it is main's `restartAgent(…, 'graceful')`: it works from every
     * state (a Broken agent starts again; a stopped or never-started one starts) and sends what the agent is owed.
     */
    const restartOne = (agentId: string): Promise<{ ok: true } | StartRefused> =>
        resolvedBridge ? resolvedBridge.agents.restart(agentId, 'graceful') : Promise.resolve({ ok: false, reason: 'Genie is not connected.' });
    /** A Start or a Restart from a list: why it was refused, or what holds it, is said on the page, where what helps is (Tynn #577). */
    const startSaid = (agentId: string): Promise<void> => {
        // Asked again: what was said about the last one is over (Tynn #1285).
        overOnDock((notice) => 'agentId' in notice && notice.agentId === agentId);
        return restartOne(agentId).then((r) => { if (!r.ok) sayOnDock(r.held ? { kind: 'held', reason: r.reason, agentId } : { kind: 'refused', reason: r.reason, workspaceId: null, agentId }); },
            (error: unknown) => sayOnDock({ kind: 'refused', reason: error instanceof Error ? error.message : String(error), workspaceId: null, agentId }));
    };
    // As this window draws it: without the approvals the person has just answered (Tynn #1255). The alerts hear the host's own.
    const [listProblem, setListProblem] = useState<AgentReadProblem | null>(null);
    const hostSnapshot = useSnapshot(resolvedBridge, setListProblem);
    const { snapshot, refused: refusedAnswer, send: sendAnswer } = useSentAnswers(hostSnapshot, shownAt);
    // THE CONNECTED MACHINE'S QUESTIONS (Tynn #726): driving another machine, its live questions reach THIS machine's
    // question window; an answer from there is put to the host's own features.act, through this window, while connected.
    const questionFeed = remoteQuestionFeed({ connected: remote.state?.connected === true, host: remote.state?.host ?? null, items: snapshot.deckItems });
    useEffect(() => { window.genie?.remoteQuestions?.report(questionFeed.host, questionFeed.items); }, [questionFeed.host, questionFeed.items]);
    const questionAct = useRef<((action: FeatureAction) => Promise<unknown>) | null>(null);
    questionAct.current = remote.state?.connected === true && resolvedBridge ? (action) => resolvedBridge.features.act(action) : null;
    // The connection a connected machine's question's visuals are read through (Tynn #835).
    const questionBridge = useRef<GenieBridge | null>(null);
    questionBridge.current = remote.state?.connected === true ? resolvedBridge ?? null : null;
    useEffect(() => window.genie?.remoteQuestions?.onAct?.((action) => {
        // A connected machine's question's VISUALS (Tynn #835): read through this window's connection to it.
        if ((action as { kind: string }).kind === 'deck.visuals') return deckVisualsAnswer((action as unknown as { item: DeckItem }).item, questionBridge.current);
        return answerOutcome(() => {
            const act = questionAct.current;
            if (!act) throw new Error('this window is no longer connected to that machine');
            return act(action);
        });
    }), []);
    // A workspace's designed tabs, once its settings are read (its tab addresses resolve from them).
    const [tabsByWorkspace, setTabsByWorkspace] = useState<ReadonlyMap<string, ReadonlyArray<{ id: string; name: string }>>>(() => new Map());
    const addressContext: AddressContext | null = snapshot.workstation && snapshot.workspaces
        // The hibernated ones too (Tynn #1285): their address still names them, so Hibernate and a link lead to their page.
        ? { workstation: snapshot.workstation.name, workspaces: addressed({ workspaces: snapshot.workspaces, hibernatedWorkspaces: snapshot.hibernatedWorkspaces }), agents: snapshot.osAgent ? [...snapshot.agents, snapshot.osAgent] : snapshot.agents, tabsOf: (id) => tabsByWorkspace.get(id) }
        : null;
    // WHAT THIS WINDOW MAY SHOW (Tynn #690): the host's welcome, never a flag of this client's — a guest the host admitted to
    // one workspace gets a window of that workspace, and every route outside it (a deep link included) lands on its page.
    const windowScope = windowScopeOf(remote.state);
    // Not readable yet (no snapshot): an old internal route is used as it is; an address waits on the Dashboard.
    const askedRoute = routeFor(address, addressContext);
    const route = routeInScope(askedRoute, windowScope, snapshot.agents);
    // The workspace the person is in, or was in last: a link to Compliance that names none opens its tab (Tynn #1290).
    const lastWorkspace = useRef<string | null>(null);
    const throughLink = (asked: string): string => complianceLink(asked, lastWorkspace.current, snapshot.workspaces?.filter((w) => !snapshot.hibernatedWorkspaces?.some((h) => h.id === w.id)) ?? null);
    const inWorkspace = routeWorkspace(route, snapshot.agents);
    useEffect(() => { if (snapshot.workspaces?.some((w) => w.id === inWorkspace)) lastWorkspace.current = inWorkspace; }, [inWorkspace, snapshot.workspaces]);
    useAddressInScope(address, (asked) => throughLink(routeInScope(asked, windowScope, snapshot.agents)), addressContext);
    /*
     * WHERE AN AGENT ACTED (genie#1265; the owner, 2026-10-27): an agent's file, tab or site never moves this window — its
     * workspace is marked, and the rail row (and the Dashboard's header) pulses until the person ARRIVES there; the arrival
     * clears it and opens what the agent opened in the workspace's file panel (core/view-requests.ts). The arrival is read
     * from the route, so every way the person moves counts — a click, a key, the palette, a notification, Back.
     */
    const [pulses, setPulses] = useState<Pulses>(NO_PULSES);
    const pulsesRef = useRef(pulses);
    pulsesRef.current = pulses;
    useEffect(() => resolvedBridge?.onWorkspacePulse?.((p) => setPulses((s) => pulse(s, p))), [resolvedBridge]);
    /** The page the window is at now, which it may not have drawn yet (Tynn #1267). */
    const routeAt = (at: string): string => routeInScope(routeFor(at, addressContext), windowScope, snapshot.agents);
    // The arrival is at the page the window is at: one asked for since this one was drawn is where the person is, and what waits here
    // waits on.
    const arriveNow = (): void => {
        // Replaced, not pushed: the person's own navigation is the history entry; this only fills in what waited there.
        replaceAddress((at) => {
            const arrived = arrive(pulsesRef.current, routeAt(at));
            if (arrived.pulses === pulsesRef.current) return null;
            pulsesRef.current = arrived.pulses;
            setPulses(arrived.pulses);
            return arrived.show === null ? null : addressContext ? addressOf(arrived.show, addressContext) : arrived.show;
        }, address);
    };
    useEffect(() => { arriveNow(); }, [route]);
    /** How often the page already shown was asked for again (Tynn #1543: a link to a file at its line, after scrolling away). */
    const [pageAsked, setPageAsked] = useState(0);
    // Clicking the row of the workspace already on screen moves no hash, and is an arrival all the same.
    const navigate = (asked: string): void => {
        const next = throughLink(asked);
        if (next !== routeAt(currentAddress(address))) writeAddress(addressContext ? addressOf(next, addressContext) : next);
        if (next === route) { arriveNow(); setPageAsked((n) => n + 1); }
    };
    // An OLD address (genie://workspace/<id>?chat=…, a link, a host navigation) is rewritten in place to the new form.
    const shownAddress = addressContext ? addressOf(route, addressContext) : address;
    // The workspace whose page this window was on was removed (Tynn #1371), said until the person closes it. Not where they removed it.
    const [workspaceGone, setWorkspaceGone] = useState<string | null>(null);
    const removedHere = useRef<ReadonlySet<string>>(new Set());
    useAddressQualifier(address, shownAddress, addressContext, (place) => { if (!removedHere.current.has(place.workspaceId) && windowScope.kind !== 'workspace') setWorkspaceGone(place.name); });
    const removeHere = (id: string) => {
        removedHere.current = new Set([...removedHere.current, id]);
        return resolvedBridge!.workspaces.remove(id);
    };
    // Leaving a remote host: the same page, on this machine.
    useAddressBack(address, { connected: remote.state?.connected === true, host: remote.state?.host ?? null, bound: Boolean(remote.bound) }, snapshot.workstation?.name ?? null);
    const [features, shownHost] = useFeatures(resolvedBridge, localRevision);
    useRunningHeard(features.toolchain?.running);
    // After a switch the window holds the other computer's until the first answer: that one's says nothing of what was put away here.
    const featuresHere = useReadHere(shownAt);
    const listIsHere = featuresHere(hostSnapshot);
    // The terminal a Show terminal was pressed for, until its own workspace has it in front.
    const [terminalAsked, setTerminalAsked] = useState<{ readonly id: string; readonly workspaceId: string } | null>(null);
    const terminalShown = useCallback(() => setTerminalAsked(null), []);
    const refusalsAway = usePutAwayOf(shownAt, featuresHere(features) ? features.toolchain : null);
    // The sites a one-workspace link shares (Tynn #1261): its guest has no feature data to read them from.
    const sharedSites = useSharedSites(resolvedBridge?.sharedSites, remote.state?.connected === true && windowScope.kind === 'workspace', `${remote.state?.viewOnly === true}:${remote.state?.locked === true}`);
    // The editors of the plugins enabled on the host (beta.33 item 14): the file panel routes claimed files to them.
    const pluginEditors = features.plugins?.editors ?? NO_PLUGIN_EDITORS;
    // The official panels' host calls (beta.33 item 14): the Repository panel's git, the ArtBoard, the files watcher.
    const panelHost = useMemo(() => ({ repo: resolvedBridge?.repo, artboard: resolvedBridge?.artboard, files: resolvedBridge?.files }), [resolvedBridge]);
    // An alert's own sound file is read by main, by key (Tynn #766 B2): the one player asks through this bridge.
    useEffect(() => { if (resolvedBridge) setCustomSoundLoader((key) => resolvedBridge.features.soundData(key)); }, [resolvedBridge]);
    const keptDrafts = useChatDrafts(resolvedBridge);
    // What this window sent and the host's rows do not have yet (Tynn #1718): kept here, so it outlives the chat it was typed in.
    // And on this device's disk, so it outlives the page too. What its agent did not take, for want of running, is among `drafts`.
    const [allDrafts, setDrafts] = useState<readonly Draft[]>([]);
    const { sends: chatSends, keeper: unsent } = useUnsent(shownAt, (back) => setDrafts((d) => [...d, ...back]));
    const drafts = useMemo(() => allDrafts.filter((d) => (d.machine ?? '') === shownAt), [allDrafts, shownAt]);
    /** A kept one is over: its host has it, or the person took it out. */
    const draftGone = (id: string): void => { unsent?.gone(id); setDrafts((all) => all.filter((x) => x.id !== id)); };
    useGoneAgents({
        bridge: resolvedBridge ?? null, snapshot: hostSnapshot, sends: chatSends, kept: drafts.map((d) => d.agentId),
        onGone: (agentId) => { for (const d of drafts) if (d.agentId === agentId) draftGone(d.id); },
    });
    // An alert's toast (genie#1211), until what it is about no longer waits (use-alerts.ts).
    const { alertToasts, setAlertToasts, dismissAlert, showAlert: raiseAlert } = useAlertToasts(snapshot.deckItems, hostSnapshot.agents);
    const showAlert = useAlertFrom(raiseAlert, shownAt, remote.state?.host ?? remote.boundName);
    /*
     * EVERY SOUND HAS A SIGHT (Tynn #1057), KEPT BY GENIE-HOST (Tynn #1139): what sounded is the host's activity log
     * (main/activity-log-host.ts) — the same rows and the same seen state in every window, across a restart of either.
     * This window only reads it and tells the host what the person has seen; it keeps no list of its own.
     */
    const activityLog = useActivityLog(resolvedBridge?.activityLog);
    // What is pinned for the person (Tynn #1611): the Dashboard's tab, the chat's pins and the sidebar's count.
    const personPins = usePins(resolvedBridge?.pins);
    /** What was said of a security alert, by its item's id, as this window saw it (Tynn #1118): kept after the item is gone. */
    const handledSeen = useRef(new Map<string, CueHandled>());
    // Going to it sees it: a workspace's page what happened there, an agent's page that agent's (the pulse's rule).
    // (On a route change only: what happens while the person stays on the page is new, as it was when it lived here.)
    const seeActivity = activityLog.see;
    useEffect(() => { activityLog.see({ route }); }, [route, seeActivity]);
    // Every small notice that comes by itself goes through here: Do Not Disturb holds them in this one place (Tynn #1768).
    const raise = useSmallNotices({ at: shownAt, settings: features.settings, settingsHere: featuresHere(features), listHere: listIsHere, deckItems: hostSnapshot.deckItems, agents: hostSnapshot.agents, show: showAlert, alone: ownBridge?.oneNotice, once: ownBridge?.oneAlert, computer: resolvedBridge === ownBridge ? '' : remote.state?.host ?? '' });
    useAlerts(listIsHere ? hostSnapshot : null, raise, resolvedBridge?.activityLog, shownAt);
    useToolchainSecurityAlerts(features.toolchain?.tools ?? null, raise);
    // EVERY KIND OF ACTION (Tynn #766 C): what an agent just did, pushed by main; the sound chosen for it, if any.
    // The send key, to every open composer, the moment the setting changes (Tynn issue #697).
    useEffect(() => { setSendKey(sendKeyFrom(features.settings.values)); }, [features.settings.values]);
    /*
     * OUTSIDE COMMUNICATIONS GOING ON (Tynn #1111): mail from agents on other workstations, for the title bar's right side while
     * each exchange goes on. Kept by the one action handler below (its sound is the generic path's: `outsidemail` is an alert
     * kind), so a probe's action shows what a real one shows; one timer redraws the header when the oldest exchange ends.
     */
    const [outsideList, setOutsideList] = useState<readonly OutsideExchange[]>([]);
    const outsideTold = useRef(new Set<string>());
    const outsideRoster = useRef(snapshot.agents);
    outsideRoster.current = snapshot.agents;
    // ...and the row's emoji (genie#1209): 👍 thumbsUp, ✅ imDone, 🧞 a Genie action, on that agent's row for a moment.
    const [rowEmoji, setRowEmoji] = useState<Readonly<Record<string, string>>>({});
    // Each provider's rate limit for the Dashboard header (buffered in main; this only stores what arrives).
    const [rateLimits, setRateLimits] = useState<Readonly<Record<string, Headroom>>>({});
    useEffect(() => resolvedBridge?.onHeadroom?.(setRateLimits), [resolvedBridge]);
    // EVERY KNOWN ACCOUNT AND THE STANDING OFFERS (Tynn #483): read from genie-host when the window opens, whenever a reading
    // reaches it, and after a switch or a Not now. The header's account chips draw them.
    // Another machine's window is told by its host that they changed (Tynn #1285), and not while it only watches.
    const [accountsSnapshot, readAccounts] = useAccounts(resolvedBridge, rateLimits, remote.state?.viewOnly === true);
    /**
     * ANOTHER MACHINE'S TERMINAL, HERE (Tynn #529 part A; sign-ins, Tynn #896): its host started a Take Over TUI or a
     * provider's own login and answered with a ticket; this window opens its own window on it. This machine's window is
     * opened by its host, so a local answer carries no ticket and nothing is done here.
     */
    const openCompanion = useCallback((r: { ok: true; terminalId?: string; ticket?: string; route?: string }, title: string) => {
        if (!remote.state?.connected || !r.ticket || !r.terminalId) return;
        const opened = remote.url ? window.genie?.remoteWindows?.openTakeOver?.(remote.url, r.terminalId, r.ticket, remote.state.host, r.route) : undefined;
        if (!opened) { showAlert({ title, body: 'This window cannot open a Take Over window for another machine.' }); return; }
        void opened.then((o) => { if (!o.ok) showAlert({ title, body: o.reason }); });
    }, [remote.state?.connected, remote.state?.host, remote.url, showAlert]);
    const takeOvers = useTakeOvers({
        ask: (agentId) => resolvedBridge ? resolvedBridge.takeOver(agentId) : Promise.resolve({ ok: false, reason: 'Genie is not connected.' }),
        // Another machine's agent (Tynn #529 part A): its TUI started there; its Take Over window opens HERE.
        opened: (r) => openCompanion(r, 'Take over'),
        // A window that drives another machine keeps a refusal under its title bar.
        saidElsewhere: () => remote.state?.connected === true,
    });
    const switchAccount = useCallback(async (provider: string, choose?: string): Promise<void> => {
        await resolvedBridge?.switchAccount?.(provider, choose).then((r) => { if (!r.ok) { showAlert({ title: 'The switch could not start', body: r.reason, action: { label: 'Retry', run: () => { void switchAccount(provider, choose); } } }); return; } openCompanion(r, 'Switch account'); }, () => {});
    }, [resolvedBridge, showAlert, openCompanion]);
    const accountsAct = useCallback(async (action: AccountsAction): Promise<AccountsActResult> => {
        const r = (await resolvedBridge?.accountsAct?.(action)) ?? { ok: false as const, reason: 'Genie’s host is not connected yet.' };
        readAccounts();
        return r;
    }, [resolvedBridge, readAccounts]);
    /** An API key goes from its field to the host and is kept nowhere on the way (Tynn #1452): no state, no notice, no Retry has it. */
    const keepAccountKey = useCallback(async (request: AccountKeyRequest, key: string): Promise<KeepKeyResult> => {
        const r = (await resolvedBridge?.keepAccountKey?.(request, key)) ?? { ok: false as const, reason: 'Genie’s host is not connected yet.' };
        readAccounts();
        return r;
    }, [resolvedBridge, readAccounts]);
    /** The failed sign-in whose card a notice's Show asked for (Tynn #1452), until it is in view. */
    const [showFailureOf, setShowFailureOf] = useState<string | null>(null);
    const failureShown = useCallback(() => setShowFailureOf(null), []);
    /** An account action from outside the Accounts popover: refused, it says why, with Retry (Tynn #1160). */
    const actOnAccounts = useCallback((action: AccountsAction, title: string): Promise<void> => {
        const refused = (reason: string) => showAlert({ title, body: reason, action: { label: 'Retry', run: () => { void actOnAccounts(action, title); } } });
        return accountsAct(action).then((r) => {
            if (r.ok) return;
            // Not a refusal: who is billed, asked before the switch (Tynn #1205).
            if (r.confirm) { showAlert({ title: r.confirm.known ? PAID_PER_USE : PAYMENT_UNKNOWN, body: r.reason, action: { label: 'Switch', run: () => { void actOnAccounts(confirmedAction(action), title); } } }); return; }
            refused(r.reason);
        }, (error: unknown) => refused(error instanceof Error ? error.message : String(error)));
    }, [accountsAct, showAlert]);
    // A FAILED SIGN-IN TRIED AGAIN OR PUT AWAY, in any window, takes its notice here with it (Tynn #1165).
    const failedSignIns = useRef<readonly string[]>([]);
    const signInFailures = accountsSnapshot?.signInFailures;
    const failuresNow = useRef(signInFailures);
    failuresNow.current = signInFailures;
    useEffect(() => {
        const now = waitingFailures(signInFailures);
        const gone = goneKeys(failedSignIns.current, now);
        failedSignIns.current = now;
        if (gone.length > 0) setAlertToasts((prev) => withoutAbout(prev, gone));
    }, [signInFailures]);
    // "Studio is signed in." goes once its provider has refused that sign-in (Tynn #1333).
    useEffect(() => { setAlertToasts((prev) => withoutAbout(prev, signedInNoticesOver(accountsSnapshot))); }, [accountsSnapshot]);
    const dismissSwitchOffer = useCallback((id: string) => resolvedBridge?.dismissSwitchOffer?.(id).then(() => readAccounts()), [resolvedBridge, readAccounts]);
    useEffect(() => {
        const handle = (action: BridgeAction): void => {
            // A RATE-LIMIT ALERT the person set (Tynn #748): its own sound, held by Do not disturb, and a notice naming the account.
            if (action.kind === 'limit-alert' && action.title && action.body) {
                // Its notice is a toast of its own (Tynn #1068): with Genie in front, no second, passing one.
                raise({ sound: { limit: action.sound ?? 'synth' }, toast: limitToast({ title: action.title, body: action.body, times: action.times }) });
                return;
            }
            // MAIL FROM ANOTHER WORKSTATION (Tynn #1111): the exchange shows on the title bar's right side; its sound below.
            if (action.kind === 'outsidemail' && action.agentId && action.id && action.from) {
                // One message sounds and shows once, however often this window is told of it.
                if (!firstTold(outsideTold.current, action.id)) return;
                const to = outsideRoster.current.find((a) => a.id === action.agentId)?.name ?? 'an agent';
                const now = Date.now();
                const ex = { id: action.id, from: action.from, to, station: action.station ?? '', at: now };
                setOutsideList((list) => addExchange(list, ex, now));
            }
            // HOW A CLAUDE SIGN-IN OR SIGN-OUT CAME OUT (Tynn #1011).
            if (action.kind === 'account-notice') {
                // One that failed carries the same thing again as its Retry (Tynn #1160).
                const retry = accountsActionOf(action.retry);
                const button = failureButton(action, (key) => { setShowFailureOf(key); navigateRef.current('genie://settings/providers'); }, retry ? () => actOnAccounts(retry, 'Accounts') : undefined);
                const about = typeof action.about === 'string' ? action.about : null;
                // One with something to press needs the person, for as long as that sign-in has failed (Tynn #1768).
                const still = button && about !== null ? { still: () => failuresNow.current === undefined || waitingFailures(failuresNow.current).includes(about) } : {};
                raise({ ...(button ? { needs: true as const } : {}), ...still, toast: { title: action.title ?? 'Accounts', body: action.body ?? '', ...(about !== null ? { about } : {}), ...(button ? { action: button } : {}) } });
                return;
            }
            // HOW AN ACCOUNT SWITCH CAME OUT (Tynn #482): the account now active, or nothing changed with Retry (one click, again).
            if (action.kind === 'account-switch') {
                const outcome = accountSwitchOutcomeOf(action.outcome);
                const said = outcome && accountSwitchToast(outcome, (provider) => { void resolvedBridge?.switchAccount?.(provider).then((r) => { if (r.ok) openCompanion(r, 'Switch account'); }, () => {}); });
                // One that worked takes the place of the one before it that did not.
                if (said) raise({ toast: said, key: `switch:${outcome.provider}`, ...(said.action ? { needs: true as const } : {}) });
                return;
            }
            if (ALERT_KINDS.some((k) => k.kind === action.kind)) raise({ sound: action.kind as AlertKind, event: [action.kind, action.agentId ?? '', action.id ?? ''].join(' ') });
            const emoji = action.agentId ? ROW_EMOJI[action.kind as RowSignalKind] : undefined;
            if (emoji && action.agentId) {
                const id = action.agentId;
                setRowEmoji((prev) => ({ ...prev, [id]: emoji }));
                setTimeout(() => setRowEmoji((prev) => { if (prev[id] !== emoji) return prev; const next = { ...prev }; delete next[id]; return next; }), ROW_EMOJI_MS);
            }
        };
        const off = resolvedBridge?.onAction?.(handle);
        // A PROBE'S WAY IN (GENIE_PAGE_PROBE only: the test VMs' rows, scripts/sound-cues-cdp.mjs): an action handed to this SAME
        // handler main's `genie:action` reaches, so what it sounds and shows is what a real one does — and to genie-host, whose
        // recorder keeps its Activity row as it keeps a real one's (Tynn #1139). A normal window has no such door.
        const probe = typeof window !== 'undefined' && window.genieTestMode === true ? (window as unknown as { genieSoundProbe?: (action: BridgeAction) => void }) : null;
        const activityLog = resolvedBridge?.activityLog;
        if (probe) probe.genieSoundProbe = (action) => { handle(action); void activityLog?.probe?.({ action }); };
        return () => { off?.(); if (probe) delete probe.genieSoundProbe; };
    }, [resolvedBridge, raise, actOnAccounts]);
    // MAIL BETWEEN AGENTS ON THE BOARD (genie#1209): a send starts a signal, a read marks it, a tick lets it go.
    const [mailSignalList, setMailSignalList] = useState<readonly MailSignal[]>([]);
    const [outsideTick, setOutsideTick] = useState(0);
    useEffect(() => {
        const end = nextExchangeEnd(outsideList, Date.now());
        if (end === null) return;
        const t = setTimeout(() => { setOutsideList((list) => liveExchanges(list, Date.now())); setOutsideTick((n) => n + 1); }, Math.max(0, end - Date.now()) + 50);
        return () => clearTimeout(t);
    }, [outsideList, outsideTick]);
    useEffect(() => resolvedBridge?.onAction?.((action) => {
        if (action.kind === 'mail-sent' && action.agentId && action.to && action.id) setMailSignalList((s) => mailSignals(s, { kind: 'sent', id: action.id!, from: action.agentId!, to: action.to!, at: Date.now() }));
        else if (action.kind === 'mail-read' && action.ids) setMailSignalList((s) => mailSignals(s, { kind: 'read', ids: action.ids!, at: Date.now() }));
    }), [resolvedBridge]);
    useEffect(() => {
        if (mailSignalList.length === 0) return;
        const t = setInterval(() => setMailSignalList((s) => mailSignals(s, { kind: 'tick', at: Date.now() })), 1_000);
        return () => clearInterval(t);
    }, [mailSignalList.length]);
    const featureAct = (action: FeatureAction): Promise<ActOutcome> =>
        shownHost.act(action).then((answer) => ({ ok: true as const, ...(formStaysOpen(action, answer) ? { stays: true } : {}) }), (error: unknown) => ({ ok: false as const, reason: refusalReason(error) }));
    // This machine is locked on Tynn, and the person is back, maybe from unlocking it (Tynn #1355).
    useAskLockOnFocus(mayAskLock(remote.state?.connected === true, features.remote), () => featureAct({ kind: 'remote.askLock' }));
    // Asked for from the menu, where there is no button to say it at.
    const showWhatsNew = (): void => { void featureAct({ kind: 'whatsNew.show' }).then((r) => { if (!r.ok) showAlert({ title: 'What’s new did not open', body: r.reason }); }); };
    useHostRequests(resolvedBridge, features.settings.values, showWhatsNew);
    // The add-workspace remote choice's GitHub asks (Add workspace parity 10): sign in where Settings does it, GitHub's own
    // install chooser, one installation's page (to approve the permission creating a repository needs), or read the
    // installations again after installing.
    const githubAsk = (ask: GithubAsk): Promise<ActOutcome> | undefined => {
        if (typeof ask === 'object') return featureAct({ kind: 'integrations.githubOpen', target: { page: 'installation', installationId: ask.approve } });
        if (ask === 'install') return featureAct({ kind: 'integrations.githubOpen', target: { page: 'install' } });
        if (ask === 'refresh') return featureAct({ kind: 'integrations.githubRefresh' });
        navigate(GITHUB_ROUTE);
        return undefined;
    };

    const parsed = parseRoute(route);
    const agentId = visibleAgentSubject(snapshot, parsed.surface === 'agent' ? parsed.agentId : null);
    const { detail, resolved, problem: detailProblem } = useAgentDetail(resolvedBridge, agentId);
    // Every conversation you open is remembered, newest first (eight), across restarts: a workspace's chat opens on the latest.
    const [openedThreads, setOpenedThreads] = useState<readonly string[]>(() => {
        try { const v: unknown = JSON.parse(window.localStorage.getItem(THREADS_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
    });
    // ALWAYS a chat, and the PERSON decides whose (Tynn #639, core/chat-scope.ts chatSubjectFor): the agent they last
    // picked — a Dashboard row, an agent's tab — kept by the window, never the address's, and never changed by navigating.
    const chatRoster = snapshot.agents;
    const [chatPick, setChatPick] = useState<string | null>(null);
    const routeAgent = parsed.surface === 'agent' ? parsed.agentId : null;
    useEffect(() => { setChatPick((pick) => chatPickAfter(parsed, chatRoster, pick)); }, [routeAgent, chatRoster]);
    // A workspace window's chat is one of ITS agents, never Genie's own or another workspace's (Tynn #690).
    const chatSubject = chatSubjectInScope(visibleAgentSubject(snapshot, chatSubjectFor(parsed, chatRoster, chatPick)), windowScope, snapshot.agents, snapshot.workspaces);
    // The chat SUBJECT's detail — never the route's `chat=` alone (the owner, 2026-10-19, three times: "THE CHAT DOES NOT
    // EVER CLOSE"). The subject is permanent (the route's, else the agent the view says); loading only for `chat=` left
    // every page reached without it showing an empty chat, which reads as a closed one. The flyout's transcript is derived
    // from the same stream the Agent view reads (`core/chat-view.ts`).
    const { detail: chatDetail, problem: chatProblem } = useAgentDetail(resolvedBridge, chatSubject, false);
    // What was pressed is over once the host shows its outcome, answered or not (Tynn #1285).
    const allWorkspaces = useMemo(() => everyWorkspace(snapshot), [snapshot.workspaces, snapshot.hibernatedWorkspaces]);
    const knownAccounts = useMemo(() => accountsSnapshot?.providers.flatMap((p) => p.accounts), [accountsSnapshot]);
    // An older host lists none: an empty list for each answer of its own, never one for all, which would stay the first computer's.
    const accountsAtWork = useMemo(() => (accountsSnapshot ? accountsSnapshot.atWork ?? [] : undefined), [accountsSnapshot]);
    const featuresAtWork = useMemo(() => features.atWork ?? [], [features]);
    useHostSays({ rows: useRosterRows(snapshot), workspaces: allWorkspaces, flows: snapshot.signals.flowsLive, offers: accountsSnapshot?.offers, accounts: knownAccounts, atWork: accountsAtWork, featuresAtWork, mcp: features.integrations ? features.integrations.mcp.problem ?? null : undefined }, [detail, chatDetail], shownAt);

    useLetGo((kind, { action, of }) => shownHost.act({ kind, action, of }).then(() => {}));

    // The selected stream row — the Inspector's subject. Deliberately NOT in the URL: the
    // design says the Inspector is closed on arrival and does not remember being open across
    // agents, so it is view state rather than a place you can be sent to. (`?at=` is the
    // shareable anchor, and it scrolls rather than selects.)
    const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
    useEffect(() => { setSelectedRowId(null); }, [agentId]);

    /**
     * AGENT OPERATIONS (§6.2) — view state for the Agent view's controls: a delete previewed and
     * awaiting confirmation, the last diagnosis, the last outcome (a refusal most of all). Reset on
     * the way to another agent so one agent's plan can never be confirmed on the next.
     */
    /**
     * WORKSPACE OPERATIONS (§6.1): adding is preview-then-confirm — the picker and the plan write
     * nothing; the person confirms the plan they were shown. The Workspace surface's hibernate /
     * wake / remove carry their own confirm and outcome, reset when the route changes workspace.
     */
    const [addPreview, setAddPreview] = useState<AddPreviewView | null>(null);
    // The Command Window's two ways to another machine (genie#1278 C1), each in its own window.
    const [connectDialog, setConnectDialog] = useState<'link' | 'workstations' | 'other' | null>(null);
    // The confirmed add is running (parity row 25), and the ONE controller every non-New confirm goes through: one add at
    // a time, busy for the whole run, and the workspace it added opened, as New opens its own (row 38; add-confirm.ts).
    const [addBusy, setAddBusy] = useState(false);
    const navigateRef = useRef(navigate);
    navigateRef.current = navigate;
    useEffect(() => {
        if (!resolvedBridge?.onShowPage) return;
        const work = new WorkInHand(document);
        const off = resolvedBridge.onShowPage((asked) => { if (!work.held()) navigateRef.current(asked); });
        return () => { work.stop(); off(); };
    }, [resolvedBridge]);
    /*
     * "IT CAME WITH AGENTS" (Add workspace parity item 6; Genie 1's WorkspaceBroughtAgents): after ANY add, the `.agents/*`
     * the workspace brought and has not registered, offered for adoption over the workspace it opened. Nothing to offer =
     * no screen; a list the host cannot read = no screen (the workspace is added; this must not hold it hostage).
     */
    const [cameWith, setCameWith] = useState<{ workspaceId: string; agents: readonly ImportedAgent[] } | null>(null);
    /** The workspace whose New agent form is open, or `null`. */
    const [newAgentFor, setNewAgentFor] = useState<string | null>(null);
    // What it starts on (Tynn #1635): asked of the host when the window opens, so a sign-in since then counts.
    const [newAgentStart, setNewAgentStart] = useState<NewAgentStart | null>(null);
    useEffect(() => {
        setNewAgentStart(null);
        if (newAgentFor === null || !resolvedBridge) return undefined;
        let here = true;
        resolvedBridge.workspaces.settings(newAgentFor).then((r) => { if (here && r.ok) setNewAgentStart(r.newAgent ?? null); }, () => undefined);
        return () => { here = false; };
    }, [newAgentFor, resolvedBridge]);
    /** Save to repo (Tynn #756): the workspace whose dialog is open. */
    const [saveFor, setSaveFor] = useState<string | null>(null);
    const loadSavePreview = useCallback(() => (saveFor !== null && resolvedBridge?.workspaces.savePreview ? resolvedBridge.workspaces.savePreview(saveFor) : Promise.resolve({ ok: false as const, reason: 'this host cannot save to the repo' })), [saveFor, resolvedBridge]);
    /** What the routed workspace's repo brings (Tynn #756): its count for the dashboard's badge, and the dialog's workspace. */
    const [cloneOfferCount, setCloneOfferCount] = useState<{ workspaceId: string; count: number } | null>(null);
    const [offersFor, setOffersFor] = useState<string | null>(null);
    const routedWorkspaceId = parsed.surface === 'workspace' ? parsed.workspaceId : null;
    const cloneOffersOf = resolvedBridge?.workspaces.cloneOffers;
    useEffect(() => {
        if (routedWorkspaceId === null || !cloneOffersOf) { setCloneOfferCount(null); return undefined; }
        let live = true;
        const look = (): void => { void cloneOffersOf(routedWorkspaceId).then((r) => { if (live && r.ok) setCloneOfferCount({ workspaceId: routedWorkspaceId, count: r.offers.length }); }, () => {}); };
        look();
        const timer = setInterval(look, 30_000);
        return () => { live = false; clearInterval(timer); };
    }, [routedWorkspaceId, cloneOffersOf]);
    const loadCloneOffers = useCallback(() => (offersFor !== null && resolvedBridge?.workspaces.cloneOffers ? resolvedBridge.workspaces.cloneOffers(offersFor) : Promise.resolve({ ok: false as const, reason: 'this host does not watch the repo' })), [offersFor, resolvedBridge]);
    const offerAgentsRef = useRef<(id: string) => void>(() => {});
    offerAgentsRef.current = (id) => {
        const read = resolvedBridge?.workspaces.importedAgents;
        if (!read) return;
        void read(id).then((r) => { if (r.ok && importedAgentsOffer(r.agents).offer) setCameWith({ workspaceId: id, agents: r.agents }); }, () => {});
    };
    const confirmAddOnce = useMemo(() => addConfirmer(() => ({ setBusy: setAddBusy, setPreview: setAddPreview, open: (route) => navigateRef.current(route), added: (id) => offerAgentsRef.current(id) })), []);
    // Add from a git URL (§6.1): the form, then the host picks the parent and the plan replaces the form.
    const [addFromGit, setAddFromGit] = useState(false);
    // From Tynn (§6.1): the person's projects while picking one; `undefined` when not picking.
    const [tynnPick, setTynnPick] = useState<TynnProjectsView | undefined>(undefined);
    // Import from Tynn, after the folder is picked (Tynn #688): whose plan is being read, and what a failure tries again.
    const [tynnPlanning, setTynnPlanning] = useState<{ projectId: string; parent: string } | null>(null);
    const [tynnRetry, setTynnRetry] = useState<{ projectId: string; parent: string } | null>(null);
    const planTynn = useMemo(() => tynnPlanner<AddPreviewView>(() => ({ setPlanning: setTynnPlanning, setPick: setTynnPick, setPreview: setAddPreview, setRetry: setTynnRetry })), []);
    const sayAddFailed = (e: unknown) => { setTynnPick(undefined); setAddPreview({ ok: false, reason: failureWords(e) }); };
    // The workspace on screen — its own views, or one of its agents' pages, which sit under its strip (Tynn #805).
    const workspaceId = routeWorkspace(route, snapshot.agents);
    const [wsView, setWsView] = useState<{ removePreview: boolean; unsavedFiles?: readonly string[] | null; lastOutcome: string | null }>({ removePreview: false, lastOutcome: null });
    // The repo registry (§6.1) of the workspace on screen: read once per workspace, re-read after an add or remove.
    const [repos, setRepos] = useState<readonly RepoEntry[] | null>(null);
    // WORKSPACE-LEVEL FAULTS for the Dashboard's group headers (a registered repo whose folder is gone): every
    // workspace's registry, read once per workspace list. Absent until read — "not seen" is not "none".
    const [workspaceFaults, setWorkspaceFaults] = useState<Record<string, WorkspaceFault | null>>({});
    // Bumped after a repo is relocated, so the faults are read again without waiting for the workspace list to change.
    const [faultsTick, setFaultsTick] = useState(0);
    // A workspace's own folder gone or back, or located elsewhere (host split P7), reads the faults again too.
    const faultKey = (snapshot.workspaces ?? []).map((w) => `${w.id}\u0000${w.name ?? ''}\u0000${w.path}\u0000${w.missing === true ? 'missing' : ''}`).join('\n');
    useEffect(() => {
        if (!resolvedBridge || !snapshot.workspaces) return;
        let live = true;
        const list = snapshot.workspaces;
        void Promise.all(list.map(async (w) => {
            const name = w.name ?? w.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? w.id;
            // Its folder is not there: its repos cannot be read, and the folder fault is the one to show.
            if (w.missing === true) return [w.id, workspaceFault(null, name, w)] as const;
            const r = await resolvedBridge.workspaces.listRepos(w.id);
            return [w.id, workspaceFault(r.ok ? r.repos : null, name)] as const;
        })).then((entries) => { if (live) setWorkspaceFaults(Object.fromEntries(entries)); });
        return () => { live = false; };
    }, [resolvedBridge, faultKey, faultsTick, localRevision]);
    const locateRepo = (workspaceId: string, slug: string, theirs: Theirs) => {
        // Opens in the envelope: the repo's folder is inside it (Tynn #835).
        const envelope = snapshot.workspaces?.find((w) => w.id === workspaceId)?.path;
        return theirs(pickFolder(`Where is ${slug} now? Pick its folder inside the envelope`, envelope)).then(async (path) => {
            const r = path ? await resolvedBridge?.workspaces.locateRepo(workspaceId, slug, path) : undefined;
            if (r?.ok) setFaultsTick((t) => t + 1);
            return r;
        });
    };
    // "Locate folder" on a workspace whose own folder is not there (host split P7): the host's picker, then its registry is
    // told where the folder is. Its answer goes back to the button (Tynn #1285).
    const locateFolder = (workspaceId: string, theirs: Theirs) => {
        const name = snapshot.workspaces?.find((w) => w.id === workspaceId)?.name ?? workspaceId;
        return theirs(pickFolder(`Where is ${name} now? Pick its folder`)).then(async (path) => {
            if (!path || !resolvedBridge) return undefined;
            const r = await (resolvedBridge.workspaces.relocate?.(workspaceId, path) ?? { ok: false as const, reason: 'This host cannot locate a workspace’s folder.' });
            if (r.ok) setFaultsTick((t) => t + 1);
            return r;
        });
    };
    // The workspace-scoped settings (§6.1) of the workspace on screen: its effective values and which it overrides.
    const [wsSettings, setWsSettings] = useState<{ values: Record<string, boolean | string>; overridden: string[] } | null>(null);
    const reloadWsSettings = (bridge: GenieBridge, id: string) => {
        void bridge.workspaces.settings(id).then((r) => {
            setWsSettings(r.ok ? { values: r.values, overridden: r.overridden } : { values: {}, overridden: [] });
            // Its designed tabs, for their addresses (core/address.ts).
            const raw = r.ok ? r.values['workspace_tabs'] : undefined;
            setTabsByWorkspace((m) => new Map(m).set(id, parseTabs(typeof raw === 'string' ? raw : '').tabs.map((t) => ({ id: t.id, name: t.name }))));
            if (!r.ok) setWsView((v) => ({ ...v, lastOutcome: r.reason }));
        });
    };
    const reloadRepos = (bridge: GenieBridge, id: string) => {
        void bridge.workspaces.listRepos(id).then((r) => {
            setRepos(r.ok ? r.repos : []);
            // Its folder was not there and is now: that line goes.
            setWsView((v) => (!r.ok ? { ...v, lastOutcome: r.reason } : v.lastOutcome?.startsWith(folderNotFound('')) ? { ...v, lastOutcome: null } : v));
        });
    };
    const folderMissing = workspaceId !== null && workspaceId !== undefined && workspaceFaults[workspaceId]?.kind === 'folder';
    useEffect(() => {
        setRepos(null);
        setWsSettings(null);
        if (resolvedBridge && workspaceId) { reloadRepos(resolvedBridge, workspaceId); reloadWsSettings(resolvedBridge, workspaceId); }
    }, [resolvedBridge, workspaceId, localRevision, folderMissing]);
    // A workspace setting changed in main — the tabs an agent made (beta.35 item 36): the workspace on screen reloads its
    // settings at once. Pushed, never polled; a window driving another machine has no push and reloads as before.
    useEffect(() => {
        if (!resolvedBridge || !workspaceId) return;
        return resolvedBridge.workspaces.onSettingsChanged?.((changed) => { if (changed === workspaceId) reloadWsSettings(resolvedBridge, workspaceId); });
    }, [resolvedBridge, workspaceId]);
    useEffect(() => { setWsView({ removePreview: false, lastOutcome: null }); }, [workspaceId]);
    // What came of asking for handoffs, on the page of the workspace this window hibernated (Tynn #1285), until it is awake again.
    const [hibernated, setHibernated] = useState<{ readonly of: string; readonly said: string | null } | null>(null);
    const asleepOf = hibernated !== null && allWorkspaces?.some((w) => w.id === hibernated.of && w.asleep === true) ? hibernated.of : null;
    useEffect(() => (asleepOf === null ? undefined : () => { setHibernated((h) => (h?.of === asleepOf ? null : h)); }), [asleepOf]);
    const hibernateSaid = hibernated !== null && hibernated.of === workspaceId ? hibernated.said : null;
    const workspaceNow = useRef(workspaceId);
    workspaceNow.current = workspaceId;
    /*
     * THE WORKSPACE'S AGENT ROSTER (agent management parity item 2; Genie 1's agents:roster / agents:adopt): its
     * `.agents/*` with no registration here, read again whenever its registered agents change — an unmount is one — and
     * Reattach adopts one (agent-adoption's rules). A host that cannot read them offers no roster.
     */
    const wsAgentNames = workspaceId ? snapshot.agents.filter((a) => a.workspaceId === workspaceId).map((a) => a.name).sort().join(',') : '';
    const [roster, setRoster] = useState<{ workspaceId: string; onDisk: readonly ImportedAgent[] | null; inTynn: readonly SharedOnly[]; archived: readonly ArchivedAgent[]; unanswered?: boolean; mounting: readonly string[]; settings: Readonly<Record<string, string>>; asking: { agentId: string; plan: DeletePlan } | null; error: string | null } | null>(null);
    const readRoster = (bridge: GenieBridge, id: string) => {
        const read = bridge.workspaces.importedAgents;
        if (!read) return;
        void read(id).then(
            (r) => setRoster((s) => (s && s.workspaceId === id ? { ...s, onDisk: r.ok ? r.agents : [], ...lookedAgain(s, r.ok ? r : {}), error: r.ok ? null : r.reason } : s)),
            (e: unknown) => setRoster((s) => (s && s.workspaceId === id ? { ...s, onDisk: [], error: e instanceof Error ? e.message : String(e) } : s)),
        );
    };
    type Roster = NonNullable<typeof roster>;
    const ofRoster = (id: string, change: (s: Roster) => Roster) => setRoster((s) => (s && s.workspaceId === id ? change(s) : s));
    /** One click (Tynn #1016): its row goes on saying so until the key is there too, on whichever side of the list it is by then. */
    const mountHere = (bridge: GenieBridge, id: string, name: string, accepted?: WiderSettings) => {
        ofRoster(id, (s) => ({ ...s, mounting: [...s.mounting, name] }));
        return bridge.workspaces.adoptAgent!(id, name, accepted)
            .then((r) => { if (r.ok && r.settingsNote) ofRoster(id, (s) => ({ ...s, settings: { ...s.settings, [name]: r.settingsNote! } })); return r; })
            .finally(() => { ofRoster(id, (s) => ({ ...s, mounting: s.mounting.filter((n) => n !== name) })); readRoster(bridge, id); });
    };
    useEffect(() => { setRoster(workspaceId ? { workspaceId, onDisk: null, inTynn: [], archived: [], mounting: [], settings: {}, asking: null, error: null } : null); }, [workspaceId]);
    /** One archived in Tynn, or one deleted here that waits (Tynn #1275): what could not be put back is said on its row. */
    const broughtBack = (bridge: GenieBridge, id: string, name: string | undefined, work: Promise<ArchiveAnswer>) => work
        .then((r) => { if (r.ok && name) ofRoster(id, (s) => ({ ...s, settings: { ...s.settings, [name]: r.note ?? '' } })); return r; })
        .finally(() => { readRoster(bridge, id); });
    // One that is archived by now has left the row it waited on, and is under Archived.
    const wsLeaving = JSON.stringify(workspaceId ? snapshot.workspaces?.find((w) => w.id === workspaceId)?.leaving ?? [] : []);
    useEffect(() => { if (resolvedBridge && workspaceId) readRoster(resolvedBridge, workspaceId); }, [resolvedBridge, workspaceId, wsAgentNames, wsLeaving]);
    useEffect(() => {
        if (!resolvedBridge || !workspaceId || !roster?.unanswered) return undefined;
        const again = setTimeout(() => readRoster(resolvedBridge, workspaceId), LOOK_AGAIN_MS);
        return () => clearTimeout(again);
    }, [resolvedBridge, workspaceId, roster]);
    // ADD A WORKSPACE (Tynn #835): the folder is picked over the HOST's disk — the remote machine's, when this window
    // drives one — then the plan is shown before anything is written.
    // THE WINDOW'S ONE PICKER (Tynn #835): every file and folder is chosen over the HOST's disk — the remote machine's
    // when this window drives one — by promise; `null` when cancelled.
    const [pickerAsk, setPickerAsk] = useState<{ opts: Parameters<PickHostPath>[0]; resolve: (picked: string | string[] | null) => void } | null>(null);
    const pickHostPath: PickHostPath | null = resolvedBridge?.host ? (opts) => new Promise((resolve) => setPickerAsk((open) => { open?.resolve(null); return { opts: withPickerStart(opts, addStart), resolve }; })) : null;
    const pickFolder = (title: string, initialPath?: string): Promise<string | null> =>
        pickHostPath ? pickHostPath({ mode: 'directory', title, ...(initialPath ? { initialPath } : {}) }).then((p) => (typeof p === 'string' ? p : null)) : Promise.resolve(null);
    /*
     * ADD A WORKSPACE — GENIE 1'S MODAL (the owner, 2026-10-21: "Look at Genie 1 … I can't create workspaces at all right
     * now"): "How should Genie start?", then New workspace (a name and a folder; Genie makes it), Open existing folder,
     * Import from Git, Import from Tynn. Every folder picker here opens at the Primary workspace (Settings → General), else
     * the host's home — never the bare drive list when anything better is known (core/add-workspace.ts `pickerStart`).
     */
    const [addOpen, setAddOpen] = useState(false);
    const hostHome = useHostHome(resolvedBridge);
    const primaryWorkspace = typeof features.settings.values?.['primary_workspace'] === 'string' ? (features.settings.values['primary_workspace'] as string) : '';
    const addStart = pickerStart({ primaryWorkspace, home: hostHome });
    const hostSep = /\\/.test(primaryWorkspace || hostHome || '') ? '\\' : '/';
    const previewAdd = () => { setAddPreview(null); setTynnRetry(null); setAddFromGit(false); setTynnPick(undefined); setAddOpen(true); };
    /*
     * OPEN EXISTING FOLDER / IMPORT FROM GIT (Add workspace parity item 7): Genie 1's wizard — the folder (or an import's
     * staging clone) is READ, then a NEW <slug>.agi is built beside it; the source is never written. A host without the
     * wizard (an older Genie this window drives) keeps the plan-then-confirm it had.
     */
    const [wizardRead, setWizardRead] = useState<SourceReadView | null>(null);
    // GENIE 1'S OPTIONAL TYNN PROJECT (Add workspace parity item 5), on New and on the wizard's Workspace step: the host's own
    // list, and — where the host can — creating one. One object per bridge, so the picker reads the list once per opening.
    const tynnLinkApi = useMemo<TynnLinkApi | undefined>(() => {
        const ws = resolvedBridge?.workspaces;
        if (!ws?.tynnProjects || tynnClosed !== null) return undefined;
        return {
            projects: () => ws.tynnProjects().then((r) => (r.ok ? { ok: true as const, projects: r.projects } : r)),
            ...(ws.tynnOwnerOptions ? { ownerOptions: () => ws.tynnOwnerOptions!() } : {}),
            ...(ws.createTynnProject ? { createProject: (input: Parameters<NonNullable<TynnLinkApi['createProject']>>[0]) => ws.createTynnProject!(input) } : {}),
        };
    }, [resolvedBridge, tynnClosed]);
    const openExisting = (theirs: Theirs, wanted: () => boolean) => openExistingFolder({
        pick: () => pickFolder('Open an existing folder', addStart),
        read: resolvedBridge?.workspaces.readSource,
        plan: async (path) => resolvedBridge?.workspaces.previewAdd(path),
        onRead: (read) => { setAddOpen(false); setWizardRead(read); },
        onPlan: (plan) => { setAddOpen(false); setAddPreview(plan); },
    }, theirs, wanted);
    const importFromGit = (url: string) => {
        const stage = resolvedBridge?.workspaces.stageFromGit;
        if (!stage) {
            void pickFolder('Where should the clone land? Pick the parent folder', addStart).then((parent) => { if (parent) void resolvedBridge?.workspaces.previewAddFromGit(url, parent).then((p) => { setAddFromGit(false); setAddPreview(p); }); });
            return;
        }
        setAddBusy(true);
        void stage(url)
            .then((r) => { setAddFromGit(false); if (r.ok) setWizardRead(r.existing ? r : { ...r, url }); else setAddPreview(r); }, (e: unknown) => { setAddFromGit(false); setAddPreview({ ok: false, reason: e instanceof Error ? e.message : String(e) }); })
            .finally(() => setAddBusy(false));
    };
    // Import from Git's browser (Add workspace parity item 8): the HOST's GitHub sign-in lists what it reaches, read each
    // time the form opens and on Refresh / Check again. A host without the call keeps the URL box alone.
    const [gitRepos, setGitRepos] = useState<RepoListing | null | undefined>(undefined);
    const loadGitRepos = () => {
        const list = resolvedBridge?.workspaces.githubRepos;
        if (!list) { setGitRepos(undefined); return; }
        setGitRepos(null);
        void list().then(setGitRepos, (e: unknown) => setGitRepos({ status: 'failed', message: e instanceof Error ? e.message : String(e) }));
    };
    const startAddFromGit = () => { setAddOpen(false); setAddPreview(null); setTynnRetry(null); setTynnPick(undefined); setAddFromGit(true); loadGitRepos(); };
    const startAddFromTynn = () => {
        setAddOpen(false);
        setAddFromGit(false);
        setAddPreview(null);
        setTynnRetry(null);
        setTynnPick(null);
        void resolvedBridge?.workspaces.tynnProjects().then((r) => setTynnPick(r), (e: unknown) => setTynnPick({ ok: false, reason: failureWords(e) }));
    };
    const workspaceRow = workspaceId ? snapshot.workspaces?.find((w) => w.id === workspaceId) ?? null : null;
    // SHARE THROUGH TYNN (Tynn #839, #587): this machine's, or the host's while its owner drives it; a guest has none.
    const shares = shareDoor({ connected: remote.state?.connected === true, isOwner: remote.state?.isOwner === true, own: ownWindowBridge()?.tynnNetwork?.shares, remote: remote.client?.shares });
    const { share, setShare, readShares, mintShare } = useShareView(shares);
    /*
     * APPS AND SCRIPTS (genie#1345): the workspace's keys, read from THIS host's local protocol — never from a window
     * driving another machine. Each action shows itself in flight, then its result; a new script key is shown once.
     */
    const appInboxBridge = !remote.state?.connected ? ownWindowBridge()?.appInbox : undefined;
    const [appInboxView, setAppInboxView] = useAppInboxView(appInboxBridge, workspaceId, wsSettings);
    const appInboxAct = (busy: NonNullable<AppInboxCardProps['busy']>, run: () => Promise<{ ok: true; state: AppInboxCardState; text?: string; token?: string; name?: string } | { ok: false; reason: string }>, done: string): void => {
        const forWorkspace = workspaceId;
        const attempt = (): void => {
            setAppInboxView((v) => (v && v.workspaceId === forWorkspace ? { ...v, busy, outcome: null } : v));
            void run().then(
                (r) => setAppInboxView((v) => (v && v.workspaceId === forWorkspace
                    ? r.ok
                        ? { ...v, busy: null, state: r.state, outcome: { ok: true, text: r.text ?? done }, ...(r.token ? { revealed: { name: r.name ?? '', token: r.token } } : {}) }
                        : { ...v, busy: null, outcome: { ok: false, text: r.reason, retry: attempt } }
                    : v)),
                (error: unknown) => setAppInboxView((v) => (v && v.workspaceId === forWorkspace ? { ...v, busy: null, outcome: { ok: false, text: error instanceof Error ? error.message : String(error), retry: attempt } } : v)),
            );
        };
        attempt();
    };
    const agentFiles = useAgentFiles(resolvedBridge ? shownHost : undefined, features, workspaceRow, shownAt);
    const workspaceOps: WorkspaceOpsProps | undefined = resolvedBridge && workspaceId && workspaceRow
        ? {
              asleep: workspaceRow.asleep === true,
              agentCount: snapshot.agents.filter((a) => a.workspaceId === workspaceId).length,
              removePreview: wsView.removePreview,
              unsavedFiles: wsView.unsavedFiles,
              // A host from before the hibernated ones were listed apart keeps it on this page.
              lastOutcome: (workspaceRow.asleep === true ? hibernateSaid : null) ?? wsView.lastOutcome,
              agentFiles,
              settings: {
                  values: wsSettings?.values ?? null,
                  overridden: wsSettings?.overridden ?? [],
                  onSet: (key, value) => resolvedBridge.workspaces.setSetting(workspaceId, key, value).then((r) => { if (r.ok) reloadWsSettings(resolvedBridge, workspaceId); return r; }),
                  onReset: (key) => resolvedBridge.workspaces.resetSetting(workspaceId, key).then((r) => { if (r.ok) reloadWsSettings(resolvedBridge, workspaceId); return r; }),
              },
              // Genie 1's default agent: this workspace's agents, the designated one, and the registry's answer (the snapshot redraws).
              defaultAgent: {
                  agents: snapshot.agents.filter((a) => a.workspaceId === workspaceId).map((a) => ({ id: a.id, name: a.name })),
                  current: workspaceRow.defaultAgentId ?? null,
                  onSet: (agentId) => resolvedBridge.workspaces.setDefaultAgent(workspaceId, agentId),
              },
              ...(resolvedBridge.workspaces.importedAgents && resolvedBridge.workspaces.adoptAgent && roster && roster.workspaceId === workspaceId
                  ? {
                        agentRoster: {
                            workspaceId,
                            registered: snapshot.agents.filter((a) => a.workspaceId === workspaceId).map((a) => ({ id: a.id, name: a.name, provider: a.provider, isDefault: a.id === workspaceRow.defaultAgentId, running: a.state !== 'stopped' })),
                            onDisk: roster.onDisk,
                            inTynn: roster.inTynn,
                            archived: roster.archived,
                            leaving: workspaceRow.leaving,
                            ...(resolvedBridge.workspaces.restoreAgent && tynnClosed === null ? { onRestore: (remoteId: string) => broughtBack(resolvedBridge, workspaceId, roster.archived.find((a) => a.remoteId === remoteId)?.name, resolvedBridge.workspaces.restoreAgent!(workspaceId, remoteId)) } : {}),
                            canArchive: tynnClosed === null,
                            ...(resolvedBridge.workspaces.settleLeaving ? { onSettleLeaving: (id: string, choice: LeavingChoice) => broughtBack(resolvedBridge, workspaceId, workspaceRow.leaving?.find((a) => a.id === id)?.name, resolvedBridge.workspaces.settleLeaving!(workspaceId, id, choice)) } : {}),
                            mounting: roster.mounting,
                            // What one still misses is in its row of the estate, so it goes by itself.
                            notes: { ...roster.settings, ...Object.fromEntries(snapshot.agents.filter((a) => a.workspaceId === workspaceId).map((a) => [a.name, [roster.settings[a.name], a.tynnMissing].filter(Boolean).join(' ')])) },
                            asking: roster.asking,
                            error: roster.error,
                            onMount: (name: string, accepted?: WiderSettings) => mountHere(resolvedBridge, workspaceId, name, accepted),
                            onUnmount: (agentId: string) => {
                                // A running one is asked about first, as on its page; a stopped one keeps its files and one click brings it back.
                                if (snapshot.agents.find((a) => a.id === agentId)?.state === 'stopped') return resolvedBridge.agents.delete(agentId, 'unmount', [], false);
                                return resolvedBridge.agents.previewDelete(agentId, 'unmount', []).then((r) => { if (r.ok) ofRoster(workspaceId, (s) => ({ ...s, asking: { agentId, plan: r.plan } })); return r; });
                            },
                            onConfirmUnmount: (agentId: string, also: string[], handoff: boolean) => resolvedBridge.agents.delete(agentId, 'unmount', also, handoff).then((r) => { if (r.ok) ofRoster(workspaceId, (s) => ({ ...s, asking: null })); return r; }),
                            onCancelUnmount: () => ofRoster(workspaceId, (s) => ({ ...s, asking: null })),
                        },
                    }
                  : {}),
              // Its default for MCP servers (Tynn #628): its agents inherit it; the snapshot brings the change back.
              mcp: {
                  rows: workspaceMcpRows({ mcpOff: workspaceRow.mcpOff, mcpSeen: workspaceRow.mcpSeen }),
                  onSet: (name: string, on: boolean) => resolvedBridge.workspaces.setMcpServer(workspaceId, name, on).then((r) => (r.ok ? { ok: true as const } : { ok: false as const, reason: r.reason }), (e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : String(e) })),
              },
              // Its colour (genie#1300): written to its project.json by the host; the snapshot brings the new colour back.
              ...(resolvedBridge.workspaces.setColor
                  ? {
                        color: {
                            current: workspaceRow.color ?? null,
                            onSet: (color: string) => resolvedBridge.workspaces.setColor?.(workspaceId, color),
                        },
                    }
                  : {}),
              governs: {
                  children: workspaceRow.governs ?? [],
                  candidates: (snapshot.workspaces ?? []).filter((w) => w.id !== workspaceId).map((w) => ({ id: w.id, name: workspaceLabel(snapshot.workspaces, w.id) })),
                  onSet: (childIds) => resolvedBridge.workspaces.setGoverns(workspaceId, childIds),
              },
              repos: {
                  list: repos,
                  // A no is said beside the form (Tynn #1287), not at the top of the page as well, where it stayed after a yes.
                  onAdd: (input) => resolvedBridge.workspaces.addRepo(workspaceId, input).then((r) => { if (r.ok) reloadRepos(resolvedBridge, workspaceId); return r; }),
                  onRemove: (slug) => resolvedBridge.workspaces.removeRepo(workspaceId, slug).then((r) => { if (r.ok) reloadRepos(resolvedBridge, workspaceId); return r; }),
                  onRemoveLock: (slug) => resolvedBridge.workspaces.removeRepoLock(workspaceId, slug).then((r) => { if (r.ok) reloadRepos(resolvedBridge, workspaceId); return r; }),
                  // Open: the files panel of this workspace (the repo's folder is in its tree). A per-folder deep link is a later row.
                  onOpen: () => navigate(`genie://workspace/${workspaceId}?files=`),
              },
              // MOVE WORKSPACE (Tynn #1133): the host moves it; the card asks for a preview, starts it and follows its status.
              ...(resolvedBridge.workspaces.movePreview && resolvedBridge.workspaces.move && resolvedBridge.workspaces.moveStatus
                  ? {
                        move: {
                            preview: (destination: string) => resolvedBridge.workspaces.movePreview!(workspaceId, destination),
                            start: (destination: string) => resolvedBridge.workspaces.move!(workspaceId, destination),
                            status: async () => { const r = await resolvedBridge.workspaces.moveStatus!(workspaceId); return r.ok ? r.status : null; },
                            ...(resolvedBridge.workspaces.moveCancel ? { cancel: () => resolvedBridge.workspaces.moveCancel!(workspaceId) } : {}),
                        },
                    }
                  : {}),
              // What came of it is said at the top; why not, at its button (Tynn #1285).
              onHibernate: () => {
                  // Their names as they are now: once it is hibernated, its agents are in no list.
                  const agents = snapshot.agents;
                  return resolvedBridge.workspaces.hibernate(workspaceId).then((r) => { if (r.ok) { setWsView((v) => ({ ...v, lastOutcome: null })); setHibernated({ of: workspaceId, said: handoffWords(r.handoffs, agents) }); } return r; });
              },
              onWake: () => resolvedBridge.workspaces.wake(workspaceId).then((r) => { if (r.ok) setWsView((v) => ({ ...v, lastOutcome: 'awake' })); return r; }),
              ...(appInboxBridge && appInboxView && appInboxView.workspaceId === workspaceId
                  ? {
                        appInbox: {
                            state: appInboxView.state,
                            busy: appInboxView.busy,
                            revealed: appInboxView.revealed,
                            outcome: appInboxView.outcome,
                            now: Date.now(),
                            onCreateKey: (name: string) => appInboxAct({ action: 'create', target: 'create' }, () => appInboxBridge.createKey(workspaceId, name), `Made ${name}: copy it now`),
                            onRevokeKey: (id: string) => appInboxAct({ action: 'revoke-key', target: `key:${id}` }, () => appInboxBridge.revokeKey(workspaceId, id), 'Key revoked: it stopped working'),
                            onRotate: (kind: AppSourceKind, id: string) => { if (kind === 'site' || kind === 'process') appInboxAct({ action: 'rotate', target: `${kind}:${id}` }, () => appInboxBridge.source(workspaceId, 'rotate', kind, id), 'Rotated'); },
                            onRevoke: (kind: AppSourceKind, id: string) => { if (kind === 'site' || kind === 'process') appInboxAct({ action: 'revoke', target: `${kind}:${id}` }, () => appInboxBridge.source(workspaceId, 'revoke', kind, id), 'Revoked'); },
                            onAllow: (kind: AppSourceKind, id: string) => { if (kind === 'site' || kind === 'process') appInboxAct({ action: 'allow', target: `${kind}:${id}` }, () => appInboxBridge.source(workspaceId, 'allow', kind, id), 'Allowed'); },
                            onDismissReveal: () => setAppInboxView((v) => (v ? { ...v, revealed: null } : v)),
                        },
                    }
                  : {}),
              onPreviewRemove: () => { void unsavedIn(shownAt, workspaceId).catch(() => null).then((unsavedFiles) => { if (workspaceNow.current === workspaceId) setWsView((v) => ({ ...v, removePreview: true, unsavedFiles })); }); },
              ...(shares ? { onShare: () => { setShare({ workspaceId, name: workspaceLabel(snapshot.workspaces, workspaceId), links: null, minted: null, problem: null, busy: false }); readShares(workspaceId); } } : {}),
              onCancelRemove: () => setWsView((v) => ({ ...v, removePreview: false })),
              // The question stays with a no, and says it (Tynn #1285). What was begun there is let go of only once the workspace is gone.
              onConfirmRemove: () => {
                  const gone = whenDeleted({ workspace: workspaceId });
                  return removeHere(workspaceId).then((r) => { if (r.ok) { gone(); letFilesGo(shownAt, workspaceId); navigate(DEFAULT_ROUTE); } return r; });
              },
          }
        : undefined;

    const [opsView, setOpsView] = useState<{ deletePreview: DeletePlan | null; diagnosis: Diagnosis | null; lastOutcome: string | null }>({ deletePreview: null, diagnosis: null, lastOutcome: null });
    useEffect(() => { setOpsView({ deletePreview: null, diagnosis: null, lastOutcome: null }); }, [agentId]);
    // Where the Provider control's switch stands (genie#1569): in flight, done, or refused with Retry — drawn beside it.
    const [providerSwitch, setProviderSwitch] = useState<{ agentId: string | null; state: ProviderSwitchState }>({ agentId, state: { kind: 'idle' } });
    /*
     * THE PROVIDER'S MODELS for the agent's picker (the owner, 2026-10-21: "make sure that the model selection for agents
     * is using actual available options from the providers"). Asked when the agent's Settings are on screen — main keeps
     * one answer per provider, so this starts no CLI after the first — and again after a change (the running session's
     * `current` moves) or on Refresh. An older host with no `models` keeps the free-text field.
     */
    const [modelChoices, setModelChoices] = useState<ModelChoices | 'loading' | undefined>(undefined);
    const [modelsAsked, setModelsAsked] = useState(0);
    // A Refresh is ONE ask of the provider again (it starts its CLI), never carried over to the next agent opened.
    const refreshModels = useRef(false);
    /*
     * A PROVIDER'S PROGRAM (Tynn #577; #897 2c-3): the .exe behind a batch wrapper, picked on the HOST's disk with this
     * window's host-disk picker (never this machine's own dialog), so any of the owner's windows can choose it; genie-host
     * keeps it. Cancelled = nothing chosen and nothing said. A choice reads the models again.
     */
    const chooseProviderProgram = pickHostPath && resolvedBridge?.chooseProviderProgram
        ? (provider: string): Promise<{ ok: true } | { ok: false; reason?: string }> =>
            pickHostPath({ mode: 'file', title: `Choose ${provider}'s program`, extensions: ['exe', 'com'] })
                .then((picked) => (typeof picked === 'string' ? resolvedBridge.chooseProviderProgram!(provider, picked) : { ok: false as const }))
                .then((r) => { if (r.ok) { refreshModels.current = true; setModelsAsked((n) => n + 1); } return r; })
        : null;
    // An entry of a .codex/config.toml that Genie switched off, put back as it was (Tynn #1246): from the chat's line and from the settings.
    const putBackEntry = (id: string, entry: string): Promise<CodexPutBack> => resolvedBridge ? resolvedBridge.agents.putBackCodexEntry(id, entry) : Promise.resolve({ ok: false, reason: 'Genie is not connected.' });
    const modelsAgent = useRef<string | null>(null);
    const modelsWanted = parsed.surface === 'agent' && parsed.tab === 'settings';
    const modelsProvider = detail?.agent.provider ?? null;
    // Started or stopped: whose answer it is changes (the running session's own, or the provider's CLI's).
    const modelsRunning = detail?.session?.running === true;
    useEffect(() => {
        const agents = resolvedBridge?.agents;
        if (!agents?.models || !agentId || !modelsWanted) { setModelChoices(undefined); return; }
        let live = true;
        const refresh = refreshModels.current;
        refreshModels.current = false;
        // Another agent's list is never shown under this one while its own is asked.
        const sameAgent = modelsAgent.current === agentId;
        modelsAgent.current = agentId;
        setModelChoices((v) => (v === undefined || refresh || !sameAgent ? 'loading' : v));
        void agents.models(agentId, refresh).then(
            (r) => { if (live) setModelChoices('provider' in r ? r : { ok: false, provider: modelsProvider ?? '', reason: r.reason }); },
            (error: unknown) => { if (live) setModelChoices({ ok: false, provider: modelsProvider ?? '', reason: error instanceof Error ? error.message : String(error) }); },
        );
        return () => { live = false; };
    }, [resolvedBridge, agentId, modelsWanted, modelsProvider, modelsRunning, modelsAsked]);
    const agentOps: AgentOpsProps | undefined = resolvedBridge && agentId
        ? {
              deletePreview: opsView.deletePreview,
              diagnosis: opsView.diagnosis,
              lastOutcome: opsView.lastOutcome,
              budgetUsd: detail?.agent.dailyBudgetUsd ?? null,
              appWakeCap: detail?.agent.appWakeCap ?? 6,
              onSetAppWakeCap: (cap) => resolvedBridge.agents.setAppWakeCap(agentId, cap),
              mode: detail?.agent.mode ?? 'manual',
              accessScope: detail?.agent.accessScope ?? 'self',
              ...(detail?.agent.accessAgents ? { accessAgents: detail.agent.accessAgents } : {}),
              // The chosen-agents picker (Tynn #526): the snapshot's agents — awake workspaces only, genie@system apart — but this one.
              accessCandidates: snapshot.agents.filter((a) => a.id !== agentId).map((a) => ({ id: a.id, name: a.name, provider: a.provider, workspaceName: (snapshot.workspaces ?? []).find((w) => w.id === a.workspaceId)?.name ?? a.workspaceId })),
              autoApprove: detail?.agent.autoApprove === true,
              manageTabs: detail?.agent.manageTabs === true,
              drivePages: detail?.agent.drivePages === true,
              // Its MCP servers (Tynn #628): Genie's own, every one a session reported, and the ones switched off.
              // Those of its apps have a list of their own.
              mcp: mcpRows({ mcpOff: detail?.agent.mcpOff, mcpOn: detail?.agent.mcpOn, mcpSeen: detail?.agent.mcpSeen }, detail?.agent.workspaceMcpOff ?? []).filter((row) => !detail?.agent.appMcp?.some((a) => a.name === row.name)),
              onSetMcpServer: (name, on) => resolvedBridge.agents.setMcpServer(agentId, name, on).then((r) => (r.ok ? { ok: true as const } : { ok: false as const, reason: r.reason }), (e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : String(e) })),
              // What its workspace's apps serve (Tynn #1033), from a host that can say it.
              ...(detail?.agent.appMcp ? { appMcp: {
                  servers: detail.agent.appMcp, choices: { mcpOff: detail.agent.mcpOff, mcpOn: detail.agent.mcpOn }, workspaceOff: detail.agent.workspaceMcpOff ?? [],
                  look: () => resolvedBridge.agents.appMcp(agentId),
                  onChange: (change) => resolvedBridge.agents.setAppMcp(agentId, change),
                  onSwitch: (name, on) => resolvedBridge.agents.setMcpServer(agentId, name, on),
              } } : {}),
              // What it does not use of Codex's own files (Tynn #1246). Who may put back is the Shell's to say.
              codexNotUsed: detail?.agent.codexNotUsed ?? [],
              onPutBackEntry: (id: string) => putBackEntry(agentId, id),
              // Its skills (Tynn #1114): the ones switched off, and the switch, as its MCP servers have.
              skillsOff: detail?.agent.skillsOff ?? [],
              onSetSkill: (name, on) => resolvedBridge.agents.setSkill(agentId, name, on).then((r) => (r.ok ? { ok: true as const } : { ok: false as const, reason: r.reason }), (e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : String(e) })),
              ...(detail?.agent.issueWatch ? { issueWatch: detail.agent.issueWatch } : {}),
              permissions: detail?.agent.permissions ?? 'all',
              model: detail?.agent.model ?? null,
              ...(modelChoices !== undefined ? { models: modelChoices } : {}),
              onRefreshModels: () => { refreshModels.current = true; setModelsAsked((n) => n + 1); },
              ...(chooseProviderProgram ? { onChooseProviderProgram: chooseProviderProgram } : {}),
              onSetModel: (model) => resolvedBridge.agents.setModel(agentId, model).then((r) => { if (r.ok) { setOpsView((v) => ({ ...v, lastOutcome: applyOutcome(detail?.agent.name ?? 'the agent', model ?? 'the provider default', r.apply ?? { when: 'next-start' }) })); setModelsAsked((n) => n + 1); } return r; }),
              onSetPermissions: (permissions) => resolvedBridge.agents.setPermissions(agentId, permissions).then((r) => { if (r.ok) setOpsView((v) => ({ ...v, lastOutcome: applyOutcome(detail?.agent.name ?? 'the agent', permissions === 'edits' ? 'edits only' : permissions === 'ask' ? 'asks before shell commands' : 'all tools', r.apply ?? { when: 'next-start' }) })); return r; }),
              onSetMode: (mode) => resolvedBridge.agents.setMode(agentId, mode),
              onSetAccessScope: (scope) => resolvedBridge.agents.setAccessScope(agentId, scope),
              onSetAccessAgents: (ids) => resolvedBridge.agents.setAccessAgents(agentId, ids),
              onSetAutoApprove: (on) => resolvedBridge.agents.setAutoApprove(agentId, on),
              onSetManageTabs: (on) => resolvedBridge.agents.setManageTabs(agentId, on),
              onSetDrivePages: (on) => resolvedBridge.agents.setDrivePages(agentId, on),
              onSetIssueWatch: (setting) => resolvedBridge.agents.setIssueWatch(agentId, setting).then((r) => (r.ok ? { ok: true as const } : { ok: false as const, reason: r.reason })),
              onRenewTynnKey: renewKeyDoor(remote.state, resolvedBridge.agents.renewTynnKey, agentId),
              onSettleSync: settleSyncDoor(remote.state, resolvedBridge.agents.settleTynnSync, agentId),
              onDecideSync: decideSyncDoor(remote.state, resolvedBridge.agents.settleTynnSync, agentId),
              tynnOwnersOnly: ownersOnlyThere(remote.state),
              // Restart is the one restart (genie#1238); Restart fresh, from the ⋯ menu, is the other operation.
              onRestart: (kind) => {
                  if (kind === 'graceful') return restartOne(agentId).then((r) => { if (r.ok) setOpsView((v) => ({ ...v, lastOutcome: 'restarted on the same conversation' })); return r; });
                  return resolvedBridge.agents.restart(agentId, 'fresh').then((r) => { if (r.ok) setOpsView((v) => ({ ...v, lastOutcome: r.kind === 'fresh' ? `restarted fresh${r.discarded ? ` — discarded conversation ${r.discarded}` : ''}` : 'restarted on the same conversation' })); return r; });
              },
              // A switch carries the conversation and keeps the old provider's to resume (Tynn story #380); switchOutcome says so.
              providerSwitch: providerSwitch.agentId === agentId ? providerSwitch.state : { kind: 'idle' },
              onSwitchDriver: (to) => {
                  const name = detail?.agent.name ?? 'the agent';
                  setProviderSwitch({ agentId, state: { kind: 'working', to } });
                  // What came of it is said beside the provider (ProviderSwitchStatus), with Retry.
                  return resolvedBridge.agents.switchDriver(agentId, to).then(
                      (r) => {
                          setProviderSwitch({ agentId, state: providerSwitchAfter(name, to, r) });
                          setOpsView((v) => ({ ...v, lastOutcome: switchOutcome(name, r) }));
                          if (r.ok && !r.noop) setModelsAsked((n) => n + 1);
                      },
                      // A switch that never answered (the host gone, the bridge broken) is a refusal too: said, with Retry.
                      (error: unknown) => setProviderSwitch({ agentId, state: { kind: 'failed', to, reason: `The switch to ${to} did not answer: ${error instanceof Error ? error.message : String(error)}` } }),
                  );
              },
              onDiagnose: () => resolvedBridge.agents.diagnose(agentId).then((r) => { if (r.ok) setOpsView((v) => ({ ...v, diagnosis: r.diagnosis })); return r; }),
              onPreviewDelete: (outcome) => resolvedBridge.agents.previewDelete(agentId, outcome, []).then((r) => { if (r.ok) setOpsView((v) => ({ ...v, deletePreview: r.plan })); return r; }),
              onConfirmDelete: (outcome, also, handoff) => {
                  // The handoff wait is bounded (45 s) but not instant: say what is happening while it runs.
                  if (handoff) setOpsView((v) => ({ ...v, lastOutcome: `asking ${detail?.agent.name ?? 'the agent'} for a handoff first — up to 45 s` }));
                  const gone = whenDeleted({ record: agentId });
                  return resolvedBridge.agents.delete(agentId, outcome, also, handoff).then((r) => {
                      if (r.ok) { gone(); setOpsView({ deletePreview: null, diagnosis: null, lastOutcome: null }); navigate(DEFAULT_ROUTE); if (r.plan.inTynn) sayOnDock({ kind: 'left', reason: leftInTynnWords(detail?.agent.name ?? 'The agent') }); }
                      else setOpsView((v) => ({ ...v, lastOutcome: null }));
                      return r;
                  });
              },
              onCancelDelete: () => setOpsView((v) => ({ ...v, deletePreview: null })),
              onSetBudget: (usd) => { void resolvedBridge.agents.setBudget(agentId, usd).then((r) => setOpsView((v) => ({ ...v, lastOutcome: r.ok ? (r.decision.kind === 'unenforceable' ? r.decision.reason : usd === null ? 'budget cleared' : `budget set to ${usd}/day`) : r.reason }))); },
          }
        : undefined;

    /**
     * The panel pinned to the dock (the file panel, lists) — view state. The chat is not pinned: it is open while the route
     * names it (`chat=`), and an open chat always holds the dock, over whatever is pinned (`dockHolder`; the owner,
     * 2026-10-17: "make the pinned chat be the only chat ux").
     */
    const [pinned, setPinned] = useState<PinnedPanel | null>(null);
    // The docked file panel's dirty buffers (§4.4): the one thing that makes a pin refuse. Reported by the panel.
    const [filesDirty, setFilesDirty] = useState(false);
    // The dock's notice (§4.4): a handoff or a refusal, said under the title bar.
    const { notice: dockNotice, say: sayOnDock, over: overOnDock } = useDockNotices(snapshot.agents);
    const panelMoved = (id: string) => (answer: { readonly moved: boolean }) => { if (answer.moved) overOnDock((notice) => ofPanel(notice, id)); return answer; };
    // Which workspace's file panel holds the dock when files are pinned (§4.3). One panel per workspace.
    const [filesWorkspaceId, setFilesWorkspaceId] = useState<string | null>(null);
    // The panels in their own windows (§4.3): the host's list, pushed; a remote bridge has none.
    const filesWindows = resolvedBridge?.files.windows;
    const filesPopped = useFilesPopped(filesWindows);
    const filesWaiting = useFilesWaiting(filesWindows);
    // An agent writing a file you have dirty is ASKED to pause, over its inbox (§4.3); lifted the same way.
    const tellAgent = (agent: string, text: string) => {
        void shownHost.act({ kind: 'inbox.send', to: agent, text }).catch((error: unknown) => {
            showAlert({ title: 'The agent was not told', body: refusalReason(error) });
        });
    };
    const toggleFilesPin = (id: string) => {
        // Pinning another workspace's panel while one is pinned moves the slot to it; the same one unpins.
        // An open chat holds the dock: pinning the file panel takes the slot from it, and the chat closes (one slot).
        const holder = dockHolder(pinned, parsed.chat !== null);
        const outcome = pinPanel(holder === 'files' && filesWorkspaceId !== id ? null : holder, 'files', filesDirty);
        if (outcome.refused !== null) { sayOnDock({ kind: 'refused', reason: outcome.refused, workspaceId: filesWorkspaceId }); return; }
        setPinned(outcome.pinned === 'chat' ? null : outcome.pinned);
        setFilesWorkspaceId(outcome.pinned === 'files' ? id : null);
        overOnDock((notice) => ofPanel(notice, id));
        if (outcome.replaced !== null) sayOnDock({ kind: 'replaced', replaced: outcome.replaced, pinned: outcome.pinned });
        // A displaced chat must leave the route too, or `chat=` reopens it in the dock on the next navigation.
        const after = routeAfterPin(route, outcome);
        if (after !== route) navigate(after);
    };
    const [chatAsked, setChatAsked] = useState(0);
    // ⌘B / Ctrl+B toggles the file panel of the workspace on screen (§4.3); ⌘J / Ctrl+J the chat flyout on genie
    // (the board's `Chat ⌘J`). Chords, so they work while typing.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const action = globalAction({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing: isTypingTarget(e.target as never) });
            // The Command Window's key is a remappable binding, handled with the nudge below (Tynn #759).
            if (action === 'open-settings') {
                e.preventDefault();
                navigate('genie://settings');
                return;
            }
            if (action === 'toggle-chat') {
                // The chat cannot close (2026-10-19): its key takes you TO it — the composer, ready to type.
                e.preventDefault();
                document.querySelector<HTMLElement>('[data-chat-composer] [contenteditable="true"], [data-chat-composer] textarea, [data-chat-composer] [role="textbox"]')?.focus({ preventScroll: true });
                // Folded in a narrow window it takes no focus: the Shell opens it, then does (Tynn #1306).
                setChatAsked((n) => n + 1);
                return;
            }
            if (action !== 'toggle-files') return;
            if (parsed.surface !== 'workspace') return;
            e.preventDefault();
            navigate(parsed.panel === 'files' ? `genie://workspace/${parsed.workspaceId}` : `genie://workspace/${parsed.workspaceId}?files=`);
        };
        // CAPTURE: Genie's chords are caught before whatever has focus can swallow them (Genie 1's hotkeys rule; CI's
        // real window, 2026-10-17: Ctrl+K never reached a bubbling listener with the chat composer focused).
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [parsed, route]);

    // THE COMPOSER-FOCUS LOG (genie#1235): the composer taking the caret unasked is logged with its cause.
    useComposerFocusLog();

    /**
     * THE ANSWER IN FLIGHT — which agent's, for which approval — and the host's last refusal (`core/approval-answering.ts`).
     * Every surface (the Agent view's card, the chat's card, the Deck's rows, the A/D keys) answers through
     * `answerApproval` (use-approval-answers.ts), and each card derives its OWN `answering` from this pair, so only the
     * approval being answered refuses a second press. A taken answer stays until its card goes (Tynn #1332); a refusal ends
     * it AND is said on that approval's card in words.
     *
     * It used to be one window-wide `answering: string | null`, set on every path and cleared by nothing — the comment
     * promised "cleared when the agent's detail changes", and no code did it — so the first approval answered in a window
     * disabled every one after it, for the life of the window (the owner, 2026-10-22: "I have agents trying to do work
     * and ask for approval from me but I can't approve anything because the UI is disabled"). And the host's `ok: false`
     * went nowhere, so a refused press looked exactly like that dead button.
     */
    const { answering, refusal: approvalRefusal, answer: answerApproval } = useApprovalAnswers((agentId, optionId, note, request) =>
        resolvedBridge ? resolvedBridge.answerApproval(agentId, optionId, note, request) : Promise.resolve({ ok: false, reason: 'Genie is not connected' }), shownAt);

    // The chat's keys (§4.4, `core/keys.ts`): A / D answer the approval parked in the chat — the letters follow the
    // composer. Never while typing. Esc does not close the docked chat.
    // The chat is always open (on its subject), so its keys work on every page — not only one whose route names `chat=`.
    const hold = useContext(ApprovalHoldContext);
    const chatApprovalHere = chatDetail?.session?.pendingApproval ?? null;
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const press = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing: isTypingTarget(e.target as never) };
            const action = chatAction(press, { open: true, approval: chatApprovalHere !== null });
            if (action === null) return;
            const optionId = approvalChoice(chatApprovalHere, action);
            if (!optionId || !chatDetail) return;
            e.preventDefault();
            if (hold && chatApprovalHere && !hold.answers(chatApprovalHere)) return;
            hold?.pressed();
            void answerApproval(chatDetail.agent.id, optionId, '', chatApprovalHere);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [chatDetail, chatApprovalHere, answerApproval, hold]);

    /**
     * The last REFUSED form answer in Pending Questions, said beside that item's Answer button (the owner, 2026-10-14: "I
     * click the answer button but nothing happens" — a refusal that only reached the console was nothing happening).
     */
    const [deckFormRefusal, setDeckFormRefusal] = useAtComputer<{ itemId: string; reason: string } | null>(shownAt, null);

    /**
     * The chat subject comes from the ROUTE, so a link can open a conversation. Navigation carries it (`carryChat`):
     * it stays on its agent inside a workspace and across surfaces of no workspace, and moves to an agent of the
     * workspace you arrive at when that is another one (`core/chat-scope.ts`).
     */
    useEffect(() => {
        if (chatSubject === null) return;
        setOpenedThreads((o) => {
            const next = rememberThread(o, chatSubject);
            try { window.localStorage.setItem(THREADS_KEY, JSON.stringify(next)); } catch { /* storage unavailable: the tabs live for this window */ }
            return next;
        });
    }, [chatSubject]);
    // The thread is DERIVED (`core/chat-view.ts`): the subject's message events with their speakers, the context
    // line, the workspace's chips. A declared agent's `unread` stays `null` — nothing reads it yet, and `0` would claim
    // you are up to date. An observed agent's thread IS its inbox thread (`observedMail`), with the inbox's own count.
    // Undelivered drafts (§4.4): a prompt the host refused because the agent was not running is KEPT here, shown in
    // the thread as not delivered, and sent by the chat's Restart (genie#1238). Never dropped, never shown as sent.
    const [draftProblems, setDraftProblems] = useState<Readonly<Record<string, { text: string; held: boolean }>>>({});
    const draftAction = (id: string, action: Promise<{ ok: boolean; reason?: string; held?: true }>): Promise<void> => {
        const problem = (text?: string, held = false) => setDraftProblems((p) => { const next = { ...p }; if (text) next[id] = { text, held }; else delete next[id]; return next; });
        return action.then((r) => problem(r.ok ? undefined : r.reason ?? 'The draft could not be sent. Try again.', r.held === true),
            (error: unknown) => problem(error instanceof Error ? error.message : String(error)));
    };
    const [paletteOpen, setPaletteOpen] = useState(false);
    const keepDraft = (agentId: string, text: string, attachments: readonly Attachment[], reason?: string, sendId?: string): void => setDrafts((d) => [...d.filter((x) => x.id !== sendId), { id: sendId ?? `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, machine: shownAt, agentId, text, at: Date.now(), ...(attachments.length > 0 ? { attachments } : {}), ...(reason ? { reason } : {}) }]);
    /**
     * One message to an agent, and what became of it (core/chat-send.ts). The chat's own copy of it (`chatSends`) is told the
     * outcome: a failure stays there, with its reason; an agent not running keeps it here as
     * not delivered, with the chat's Restart (genie#1238). A Take Over window has no session to prompt: its mail goes to
     * its inbox, which its TUI reads over MCP.
     */
    const send = (agentId: string, text: string, attachments: readonly Attachment[] = [], sendId?: string, machine = shownAt): Promise<ChatSendOutcome> => {
        // Its agent is on another machine than the one this window shows now: an agent of this one may have the same id.
        if (machine !== shownAt) return Promise.resolve({ kind: 'failed', reason: 'This window went to another computer before it was sent.' });
        const row = snapshot.agents.find((r) => r.id === agentId);
        return deliverChat(row ? chatSendFor(row) : { kind: 'prompt' }, text, attachments, {
            prompt: resolvedBridge ? (t, files) => resolvedBridge.prompt(agentId, t, files, sendId) : null,
            mail: async (to, t) => { await shownHost.act({ kind: 'inbox.send', to, text: t }); },
            keepUndelivered: () => keepDraft(agentId, text, attachments, undefined, sendId),
        });
    };
    /**
     * An undelivered draft's button: `Send now` while its agent runs, else THE CHAT'S ONE RESTART (genie#1238). A Restart
     * is the one restart — it works from every state (it used to be a graceful restart for a Broken agent, which always
     * refused, or an `openAgent` that did nothing for one whose run had ended) — and main sends every undelivered message
     * in the agent's record, in order, once. Then this window's own kept drafts to it (prompts refused while it was not
     * running, which never reached the record), in the order written.
     */
    /** A kept one goes under its own id, and is drawn until its row is there (Tynn #1718). */
    const sendKept = (d: Draft): Promise<{ ok: boolean; reason?: string }> => (resolvedBridge
        ? resolvedBridge.prompt(d.agentId, d.text, d.attachments ?? [], d.id).then((sent) => {
            if (!sent.ok) return sent.lost ? { ok: false, reason: `Genie cannot tell whether it arrived: ${sent.reason ?? 'its answer was lost'}` } : sent;
            chatSends.hostHas(d.id, d.agentId, d.text, {
                ...(chatThread?.agentId === d.agentId ? { seen: seenNow({ ...chatThread, messages: chatThread.messages.filter((m) => m.id !== d.id) }, d.text) } : {}),
                ...(d.attachments ? { attachments: d.attachments.map((a, i) => ({ id: `${i}`, name: a.name })) } : {}),
            });
            draftGone(d.id);
            return sent;
        })
        : Promise.resolve({ ok: false, reason: 'Genie is not connected.' }));
    const restartAndSend = (draftId: string): void => {
        if (!resolvedBridge) return;
        const message = chatThread?.messages.find((m) => m.id === draftId);
        const queued = message?.promptId ? message : undefined;
        const draft = drafts.find((d) => d.id === draftId);
        const agentId = queued && chatThread ? chatThread.agentId : draft?.agentId;
        if (!agentId) return;
        if (message?.resend === 'send') {
            draftAction(draftId, queued ? resolvedBridge.resolvePrompt(agentId, queued.promptId!, 'send') : draft ? sendKept(draft) : Promise.resolve({ ok: true }));
            return;
        }
        const kept = drafts.filter((d) => d.agentId === agentId && !d.reason);
        draftAction(draftId, restartOne(agentId).then(async (r) => {
            if (!r.ok) return r;
            for (const d of kept) {
                const sent = await sendKept(d);
                if (!sent.ok) return { ok: false, reason: sent.reason ?? 'A kept message could not be sent.' };
            }
            return { ok: true };
        }));
    };
    /**
     * SEND ALL NOW, WITH A RESULT EACH (Tynn #1089; the owner: "clicking the send all now button does nothing at all"). Each
     * kept message in the order written, one at a time (core/send-all.ts): a queued one by the host's Send (`resolvePrompt`;
     * one the run already holds answers `waiting`), this window's own kept draft by a prompt, and — the agent not running —
     * THE ONE RESTART once, which delivers everything owed. The bar shows how far it is and what became of each.
     */
    const [sendAllState, setSendAllState] = useState<{ agentId: string; state: SendAllState } | null>(null);
    const sendAllKept = (items: readonly SendAllItem[]): Promise<unknown> | undefined => {
        const bridge = resolvedBridge;
        const thread = chatThread;
        if (!bridge || !thread) return undefined;
        const agentId = thread.agentId;
        let restarted: Promise<SendOutcome> | null = null;
        const restart = (): Promise<SendOutcome> => (restarted ??= restartOne(agentId).then(async (r) => {
            if (!r.ok) return r;
            for (const d of drafts.filter((x) => x.agentId === agentId && !x.reason)) {
                const sent = await sendKept(d);
                if (!sent.ok) return { ok: false as const, reason: sent.reason ?? 'A kept message could not be sent.' };
            }
            return { ok: true as const };
        }));
        const one = async (item: SendAllItem): Promise<SendOutcome> => {
            const message = thread.messages.find((m) => m.id === item.id);
            const draft = drafts.find((d) => d.id === item.id);
            if (message?.resend !== 'send') {
                const back = await restart();
                // A Restart sends what was not delivered, and never by itself one that may have been read (Tynn #1214).
                if (!back.ok || message?.unsure !== true) return back;
            }
            if (message?.promptId) {
                const r = await bridge.resolvePrompt(agentId, message.promptId, 'send');
                return r.ok ? { ok: true, ...((r as { waiting?: true }).waiting ? { waiting: true as const } : {}) } : r;
            }
            if (draft) {
                const sent = await sendKept(draft);
                return sent.ok ? { ok: true } : { ok: false, reason: sent.reason ?? 'The message could not be sent.' };
            }
            return { ok: false, reason: 'This message is no longer in the chat.' };
        };
        return Promise.resolve(sendAll(items, one, (state) => {
            setSendAllState({ agentId, state });
            // The results stay at the bar for a while, then go; a newer Send all replaces them at once.
            if (!state.running) setTimeout(() => setSendAllState((now) => (now?.state === state ? null : now)), 30_000);
        }));
    };
    // Derived when its inputs change, not on every render of the window (the owner, 2026-10-20: "severe UI lag"): the
    // thread reads every row of the subject's ledger.
    // FOLLOWING LIVE (the owner, 2026-10-22): an update derives only the lines the chat shows (core/chat-view.ts
    // chatTailStart) — the flyout says how many, and asks for more when the person pages into earlier history.
    const [chatLines, setChatLines] = useState(CHAT_LIVE_LINES);
    // And the messages from before the ledger, read from the log as the chat needs them (Tynn #1252).
    const olderChat = useOlderChat(resolvedBridge ?? null, chatDetail, chatLines);
    // NOT ON EVERY ESTATE SNAPSHOT (genie#1340): the thread reads only the agents' ids, names and fidelity, and the
    // snapshot changes whenever any agent's status does — twenty times a second with eleven at work. Keyed on what it
    // reads, the list it is given changes only when one of those does.
    // Genie's own agent is not among the workspace agents, and it sends mail (Tynn #621): the chat names it too.
    const agentsKey = chatAgentsKey(snapshot.osAgent ? [...snapshot.agents, snapshot.osAgent] : snapshot.agents);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const chatAgents = useMemo(() => (snapshot.osAgent ? [...snapshot.agents, snapshot.osAgent] : snapshot.agents), [agentsKey]);
    // Keyed on what it says, not on the object, which is new with every snapshot (Tynn #1164).
    const chatComing = chatDetail === null ? null : comingOf(snapshot, chatDetail.agent.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const chatBase = useMemo(() => (chatSubject === null ? null : chatThreadFrom(chatDetail, chatSubject, chatAgents, Date.now, chatLines, chatComing, olderChat.pages)), [chatDetail, chatSubject, chatAgents, chatLines, chatComing?.phase, chatComing?.words, olderChat.pages]);
    const chatRunning = chatDetail !== null && chatBase !== null && chatDetail.agent.id === chatBase.agentId && chatDetail.session?.running === true;
    const inboxRecent = features.inbox?.recent ?? null;
    const observedRecent = chatBase?.loaded ? chatDetail?.comms ?? inboxRecent : inboxRecent;
    // The same thread object until something it shows changed, so the chat does not draw again for nothing.
    const chatDrafts: ChatThread | null = useMemo(() => chatBase === null
        ? null
        : withDrafts(chatBase.fidelity === 'observed' ? { ...chatBase, ...observedMail(observedRecent, chatBase.agentId, chatBase.name, chatAgents) } : chatBase, drafts, { running: chatRunning }), [chatBase, observedRecent, chatAgents, drafts, chatRunning]);
    const chatThread: ChatThread | null = useMemo(() => (chatDrafts === null || Object.keys(draftProblems).length === 0 ? chatDrafts : { ...chatDrafts, messages: chatDrafts.messages.map((m) => {
        const problem = draftProblems[m.id];
        return problem ? { ...m, draftProblem: problem.text, draftHeld: problem.held } : m;
    }) }), [chatDrafts, draftProblems]);
    // One whose answer was lost, and whose row is there after all (Tynn #1718).
    useEffect(() => { for (const d of drafts) if (chatBase?.messages.some((m) => m.sendId === d.id)) draftGone(d.id); });
    const typing = useTypingMirror(resolvedBridge, chatThread?.agentId ?? null);
    /** Why not is said under the message. */
    const discardDraft = (draftId: string): Promise<void> | undefined => {
        const queued = chatThread?.messages.find((m) => m.id === draftId && m.promptId);
        if (queued && chatThread && resolvedBridge) return draftAction(draftId, resolvedBridge.resolvePrompt(chatThread.agentId, queued.promptId!, 'discard'));
        draftGone(draftId);
        return undefined;
    };

    // SAVED PROMPTS (Tynn #758): the library from Settings → Agents, sent from the Command Window or by a prompt's own
    // hotkey to the agent in front of the person — its chat if open, else the agent on screen, else Genie — and that chat
    // is opened, so a key press is never a send nobody saw.
    const savedRaw = features.settings.values?.['saved_prompts'];
    const savedPrompts: SavedPrompt[] = parsePromptLibrary(typeof savedRaw === 'string' ? savedRaw : undefined);
    const [promptPlatform, setPromptPlatform] = useState('generic');
    useEffect(() => { setPromptPlatform(detectPlatform(browserPlatformHints()) === 'apple' ? 'darwin' : 'generic'); }, []);
    const sendToAgentInFront = (text: string): void => {
        const to = promptTarget({ chat: chatDetail?.agent.id ?? chatSubject, agentOnScreen: parsed.surface === 'agent' ? parsed.agentId : null });
        // In its chat from the press on, as what is typed there (Tynn #1718); one that fails stays there with the reason.
        chatSends.send(to, text, { ...(chatThread?.agentId === to ? { seen: seenNow(chatThread, text) } : {}), deliver: (h, leaves) => { leaves(); return send(to, text, [], h.id, h.machine); } });
        if (parsed.chat !== to) navigate(formatRoute({ ...parsed, chat: to }));
    };
    const sendSavedPrompt = (prompt: SavedPrompt): void => sendToAgentInFront(prompt.text);
    // GENIE'S REMAPPABLE KEYS (Tynn #759): the Command Window (Ctrl/⌘+K) and the ForceTheQuestion nudge (F5) — Genie 1's
    // words to the agent in front of you, for a question it asked in plain text where nobody was looking.
    const bindings = bindingsFrom(features.settings.values);
    // CAPTURE, as Genie's own chords are: these keys are chords or function keys, so they act while typing too.
    // Re-bound every render so it always acts with the current route, bindings and library.
    useEffect(() => {
        const onKey = (e: KeyboardEvent): void => {
            // Not in Settings' key recorders — a key pressed there is being assigned.
            if ((e.target as Element | null)?.closest?.('[data-prompt-hotkey], [data-react-fancy-hotkey-capture][data-state="capturing"]')) return;
            const press = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, typing: isTypingTarget(e.target as never) };
            const action = hotkeyAction(press, bindings, promptPlatform);
            if (action === 'open-palette') {
                e.preventDefault();
                if (windowScope.kind === 'workstation') setPaletteOpen(true);
                return;
            }
            if (paletteOpen) return;
            if (action === 'ftq-nudge') {
                e.preventDefault();
                e.stopPropagation();
                if (look === null) sendToAgentInFront(FTQ_NUDGE_TEXT);
                return;
            }
            const prompt = promptForPress(savedPrompts, press, promptPlatform);
            if (!prompt) return;
            e.preventDefault();
            e.stopPropagation();
            if (look === null) sendSavedPrompt(prompt);
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    });

    // A route this build cannot serve goes home rather than leaving a blank body under a
    // stale address — the one state a person cannot get out of without knowing a shortcut.
    // It happens in practice: a hash left over from a previous version survives an upgrade.
    const surface = parsed.surface;
    const hiddenWorkspaceIds = new Set([...(snapshot.hibernatedWorkspaces ?? []).map((w) => w.id), ...(snapshot.workspaces ?? []).filter((w) => w.asleep).map((w) => w.id)]);
    const lastFlowOwner = useRef<{ id: string; workspaceId: string } | null>(null);
    const currentFlow = parsed.surface === 'flow' ? features.flows?.flows.find((flow) => flow.id === parsed.flowId) : null;
    if (currentFlow) lastFlowOwner.current = { id: currentFlow.id, workspaceId: currentFlow.workspaceId };
    const flowWorkspaceId = parsed.surface === 'flow' ? parsed.workspaceId ?? (lastFlowOwner.current?.id === parsed.flowId ? lastFlowOwner.current.workspaceId : null) : null;
    useEffect(() => {
        // A link to Compliance that names no workspace is no page, and waits for the workspaces (`throughLink`).
        const stays = (s: Surface): boolean => s === 'compliance' || SERVABLE.includes(s);
        if (!stays(surface)) replaceAddress((at) => (stays(parseRoute(routeAt(at)).surface) ? null : DEFAULT_ROUTE), address);
    }, [surface]);

    // A TAKE OVER WINDOW renders the terminal and nothing else: no rail, no bar, no Deck. The
    // TUI is the window (§1).
    if (parsed.surface === 'takeover') {
        // Another machine's terminal (Tynn #529 part A): nothing until this window's companion connection is up, then the
        // TUI from that machine, with why it can no longer type when its window stops driving.
        if (remote.bound) {
            if (!remote.state?.connected) {
                return (
                    <div data-remote-takeover-connecting="" className="flex h-full items-center justify-center bg-[var(--bg-0)] p-8 text-sm text-[var(--fg-2)]">
                        {remote.state?.lastRefusal ?? `Connecting to ${remote.boundName ?? 'the other machine'}…`}
                    </div>
                );
            }
            return (
                <div className="flex h-full flex-col">
                    <RemoteRefusalBar refusal={remote.state.lastRefusal} needsBaton={false} driver={remote.state.driver} onTakeControl={() => {}} onDismiss={remote.clearRefusal} />
                    <div className="min-h-0 flex-1">
                        <TakeOverWindow terminalId={parsed.terminalId} terminals={resolvedBridge?.terminals ?? NO_TERMINALS} login={parsed.login} switching={parsed.switching} choose={parsed.choose} noTynn={parsed.noTynn} />
                    </div>
                </div>
            );
        }
        return <TakeOverWindow terminalId={parsed.terminalId} terminals={resolvedBridge?.terminals ?? NO_TERMINALS} login={parsed.login} switching={parsed.switching} choose={parsed.choose} noTynn={parsed.noTynn} updates={resolvedBridge?.updates} />;
    }
    // THE FLOW EDITOR IN ITS OWN WINDOW (genie#1204, Genie 1's genie#505): fancy-flow's canvas and nothing else.
    if (parsed.surface === 'flow') {
        return (
            <OnlyLookProvider reason={lookWords}><FlowEditorWindow
                flowId={parsed.flowId}
                workspaceId={parsed.workspaceId}
                run={parsed.run ?? null}
                hibernated={flowWorkspaceId !== null && hiddenWorkspaceIds.has(flowWorkspaceId)}
                data={features}
                workspaces={snapshot.workspaces ?? []}
                act={(action) => (resolvedBridge ? resolvedBridge.features.act(action) : Promise.reject(new Error('This runs inside Genie.')))}
                onSaved={(id) => replaceAddress((at) => (parseRoute(routeAt(at)).surface === 'flow' ? `genie://flow/${encodeURIComponent(id)}` : null), address)}
            /></OnlyLookProvider>
        );
    }
    // THE FILE PANEL IN ITS OWN WINDOW (§4.3): the panel and nothing else; closing the window docks it back.
    if (parsed.surface === 'files') {
        const ws = snapshot.workspaces?.find((w) => w.id === parsed.workspaceId && !w.asleep) ?? null;
        return (
            <PluginEditorsContext.Provider value={pluginEditors}>
            <OnlyLookProvider reason={lookWords}><FilesWindow
                workspace={ws}
                hibernated={hiddenWorkspaceIds.has(parsed.workspaceId)}
                loading={snapshot.workspaces === null}
                files={resolvedBridge?.files ?? NO_FILES}
                onBringBack={() => window.close()}
                onPause={(agent: string, path: string, why?: 'conflict') => tellAgent(agent, why === 'conflict' ? conflictMessage(path) : pauseMessage(path))}
                onResume={(agent, path) => tellAgent(agent, resumeMessage(path))}
            /></OnlyLookProvider>
            </PluginEditorsContext.Provider>
        );
    }

    // THE COMMAND WINDOW (Tynn #757): Genie's things on offer, in Genie 1's order of reach — your saved prompts (#758),
    // the verbs, every workspace, every agent (named with its workspace).
    const paletteActions: Array<{ id: string; label: string; run: () => void }> = [
        { id: 'go-dashboard', label: 'Open the Dashboard', run: () => navigate('genie://dashboard') },
        // The Deck merged into the Dashboard (Tynn #730): what needs the person is the Dashboard's "Needs you" view.
        { id: 'go-needs-you', label: 'Show what needs me', run: () => { setDashboardFilter('needsYou', true); navigate('genie://dashboard'); } },
        { id: 'go-councils', label: 'Open Councils', run: () => navigate('genie://councils') },
        { id: 'go-hosting', label: 'Open Hosting', run: () => navigate('genie://hosting') },
        { id: 'go-compliance', label: 'Open Compliance', run: () => navigate('genie://compliance') },
        { id: 'go-settings', label: 'Open Settings', run: () => navigate('genie://settings') },
        // Not on a link that only looks: the host records what was seen, and the title bar has no button for it there either.
        ...(look === null ? [{ id: 'whats-new', label: 'What’s new in Genie', run: showWhatsNew }] : []),
        // Another window of Genie's browser, on the machine this window shows (Tynn #1078).
        ...(resolvedBridge?.browserWindow ? [{ id: 'new-browser-window', label: 'New browser window', run: () => { void resolvedBridge.browserWindow?.open(undefined, undefined, true); } }] : []),
        ...(look === null ? [{ id: 'add-workspace', label: 'Add a workspace…', run: () => previewAdd() }] : []),
        // genie#1278 C1: paste a share link, or find my workstations .
        ...connectPaletteActions().map((a) => ({ id: a.id, label: a.label, run: () => setConnectDialog(a.id === OPEN_SHARE_LINK_ACTION.id ? 'link' : 'workstations') })),
    ];
    const paletteItems: CommandItem[] = [
        ...(look === null ? promptPaletteItems(savedPrompts, promptPlatform) : []),
        ...paletteActions.map((a) => ({ id: a.id, category: 'action' as const, label: a.label })),
        ...(snapshot.workspaces ?? []).map((w) => ({ id: w.id, category: 'workspace' as const, label: w.name ?? w.id, hint: w.path })),
        ...snapshot.agents.map((a) => {
            const where = (snapshot.workspaces ?? []).find((w) => w.id === a.workspaceId);
            return { id: a.id, category: 'agent' as const, label: a.name, hint: where ? (where.name ?? where.id) : a.provider };
        }),
    ];

    // This window's machine cannot be opened any more (Tynn #1293): another one opens in its own window, and this one has nothing left to show.
    const wayInGone = remote.bound !== null && remote.relayConnect.kind === 'failed' && remote.relayConnect.over === true;
    const leaveDeadWay = (opened: string): void => { if (wayInGone && opened !== relayWorkstationOf(remote.bound ?? '') && typeof window !== 'undefined' && window.genie?.remoteWindows) window.close(); };
    const connectingTo = connectDialog ? (
        <ConnectDialog
            key={connectDialog}
            mode={connectDialog}
            onClose={() => setConnectDialog(null)}
            onSwitch={setConnectDialog}
            workstations={remote.tynnWorkstations}
            onOpenWorkstation={(w: TynnWorkstationRow) => openRemoteHost(`relay:${w.id}`, bridge, typeof window === 'undefined' ? undefined : window.genie, (u) => { void remote.connect({ host: u, pin: '', label: '' }); }, w.name).then(() => leaveDeadWay(w.id))}
            onOpenSurface={() => setConnectDialog('other')}
            other={<ConnectRemote state={remote.state} remembered={remote.remembered} onConnect={(i) => { void remote.connect({ ...i, entered: i.host }); }} onDisconnect={remote.disconnect} known={remote.known} onForgetHost={remote.forget} onReconnect={remote.returnTo} returnsTo={remote.returnsTo} onOpenHost={(url: string) => openRemoteHost(url, bridge, typeof window === 'undefined' ? undefined : window.genie, (u) => { void remote.connect({ host: u, pin: '', label: '' }); })} tynnWorkstations={remote.tynnWorkstations} onOpenWorkstation={(w: TynnWorkstationRow) => openRemoteHost(`relay:${w.id}`, bridge, typeof window === 'undefined' ? undefined : window.genie, (u) => { void remote.connect({ host: u, pin: '', label: '' }); }, w.name)} onOpenLink={() => setConnectDialog('link')} onRefresh={remote.reloadTynnWorkstations} onRecheck={remote.recheckTynnWorkstations} refresh={remote.tynnRefresh} />}
            openLink={typeof window === 'undefined' ? undefined : window.genie?.tynnNetwork?.openLink}
            onWindowOpened={typeof window === 'undefined' ? undefined : window.genie?.tynnNetwork?.onWindowOpened}
            refresh={remote.tynnRefresh}
            onRefresh={remote.reloadTynnWorkstations}
            onRecheck={remote.recheckTynnWorkstations}
        />
    ) : null;
    // A remote host's window (Tynn #819) shows its host's Genie or nothing of this machine's: until connected, only its
    // connecting screen — Reconnect, or the PIN when this device is not paired.
    if (remote.bound && !remote.state?.connected) {
        // A Tynn workstation (relay:<id>): its name and the steps, offline said as such, Retry — no host/PIN form, no id.
        // A tailnet host (ws:// / wss://): its host name, with the host/PIN form — that IS its way in.
        const tailnetHost = remote.bound.replace(/^wss?:\/\//, '').replace(/\/genie$/, '');
        return (
            <div data-remote-window={remote.bound} className="flex h-full flex-col items-center justify-center gap-4 bg-[var(--bg-0)] p-8 text-[var(--fg-1)]">
                {/* A host outside the support window keeps its link open for its update (Tynn #894), and a host restarting on
                    its update drops it: either way the update's prompt, progress and result stay on screen (Tynn #1108). */}
                {remote.hostUpdate.offered && remote.hostUpdate.host ? (
                    <div className="w-full max-w-xl overflow-hidden rounded-lg border border-[var(--border-1)]">
                        <HostUpdatePrompt host={remote.hostUpdate.host} hostBuild={remote.state?.hostBuild ?? null} clientBuild={remote.hostUpdate.ownBuild} step={remote.hostUpdate.step} onUpdate={remote.hostUpdate.start} onDismiss={remote.hostUpdate.dismiss} />
                    </div>
                ) : null}
                {relayWorkstationOf(remote.bound) !== null ? (
                    <RelayConnecting name={remote.boundName} state={remote.relayConnect} onRetry={remote.reconnect} onMachines={() => setConnectDialog('workstations')} signIn={signInHere} />
                ) : remote.lockedOut ? (
                    <LockedOutPanel lockedOut={remote.lockedOut} device="computer" />
                ) : hostUpdateRunning(remote.hostUpdate.step) ? (
                    // The update's own card above says where it stands.
                    null
                ) : remote.returning !== null ? (
                    <HostReturning name={remote.hostUpdate.host ?? tailnetHost} reason={remote.returning} restarts={remote.restarts} />
                ) : (
                    <>
                        <h1 className="text-sm font-semibold">Connecting to {tailnetHost}…</h1>
                        <ConnectRemote state={remote.state} remembered={[remote.boundEntered ?? remote.bound]} onConnect={(i) => { void remote.connect({ ...i, entered: i.host }); }} onDisconnect={remote.disconnect} onReconnect={remote.returnTo} returnsTo={remote.returnsTo} upgrade={remote.upgrade} />
                    </>
                )}
                {connectingTo}
            </div>
        );
    }
    /*
     * WHAT SOUNDED, FOR THE SIDEBAR AND THE DASHBOARDS (Tynn #1057). Opening a cue goes to what it is about the way its row
     * would: an agent's opens its chat beside the page (the Dashboard row's click), a workspace's opens the workspace; either
     * sees it. One of the whole machine has nowhere to go, and is seen where it is.
     */
    for (const i of snapshot.deckItems ?? []) { const said = cueHandledOf(i); if (said) handledSeen.current.set(i.id, said); }
    const soundCuesView: SoundCuesView = {
        cues: activityLog.cues,
        osAgentId: snapshot.osAgent?.id ?? null,
        // What a chip names (Tynn issue #771): read now, so an agent the roster learned after its cue was kept is named too.
        names: {
            agents: Object.fromEntries((snapshot.osAgent ? [...snapshot.agents, snapshot.osAgent] : snapshot.agents).map((a) => [a.id, a.name])),
            workspaces: Object.fromEntries([...(snapshot.hibernatedWorkspaces ?? []), ...(snapshot.workspaces ?? [])].map((w) => [w.id, w.name ?? w.path.split(/[\\/]/).filter(Boolean).pop() ?? w.id])),
        },
        // Opening a chip goes to what it is about and clears NOTHING (Tynn #1118, the owner: a click that cleared the red shield
        // and showed nothing). Only its × clears it; arriving at a workspace still sees what happened there (seeRoute).
        onOpen: (cue: SoundCue, _ids: readonly string[]) => {
            if (cue.agentId) setChatPick(cue.agentId);
            else if (cue.workspaceId && snapshot.workspaces?.some((w) => w.id === cue.workspaceId)) navigate(`genie://workspace/${cue.workspaceId}`);
        },
        // A security alert's GitHub page, in the person's browser (the window opens https links outside, as a terminal's do).
        onOpenLink: (url: string) => { if (isAlertUrl(url) && typeof window !== 'undefined') window.open(url, '_blank', 'noopener'); },
        // Who has it, or what an agent said of it (core/security-notices.ts). Remembered by the window once seen, so the
        // row still says it after the alert left the host's list.
        handledOf: (deckId: string) => { const item = (snapshot.deckItems ?? []).find((i) => i.id === deckId); return item ? cueHandledOf(item) : handledSeen.current.get(deckId) ?? null; },
        onSee: (ids: readonly string[]) => activityLog.see({ ids }),
        onClear: activityLog.clear,
    };
    return (
        <OnlyLookProvider reason={lookWords}>
        <HostPathPickerContext.Provider value={pickHostPath}>
        <PluginEditorsContext.Provider value={pluginEditors}>
        <PanelHostContext.Provider value={panelHost}>
        <ShownComputerContext.Provider value={shownAt}><PutAwayContext.Provider value={refusalsAway}>
        {localState?.phase === 'failed' ? (
            <div role="alert" className="fixed bottom-4 left-1/2 z-50 flex max-w-xl -translate-x-1/2 items-center gap-3 rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-3 text-sm text-[var(--fg-1)] shadow-lg">
                <span>{localState.reason}</span>
                <Button size="xs" type="button" className="rounded border border-[var(--border-1)] px-3 py-1 hover:bg-[var(--bg-2)]" onClick={() => local?.retry()}>Retry</Button>
            </div>
        ) : null}
        <SoundCuesContext.Provider value={soundCuesView}>
        <PinsContext.Provider value={personPins}><TakeControlContext.Provider value={remote.state?.connected === true ? remote.takeControl : null}>
        <Shell
            pageAsked={pageAsked}
            chatAsked={chatAsked}
            alertToasts={alertToasts}
            outsideExchanges={outsideList}
            onDismissAlert={dismissAlert}
            pulsingWorkspaces={pulsingIds(pulses)}
            rowEmoji={rowEmoji}
            rateLimits={rateLimits}
            accounts={accountsSnapshot}
            onSwitchAccount={switchAccount}
            onDismissSwitchOffer={dismissSwitchOffer}
            onAccountsAct={accountsAct}
            onKeepAccountKey={keepAccountKey}
            showFailureOf={showFailureOf}
            onFailureShown={failureShown}
            mailSignals={mailSignalList}
            route={route}
            address={shownAddress}
            snapshot={snapshot}
            hibernateSaid={hibernateSaid}
            // Why not is said at the row that was pressed (Tynn #1285).
            onWakeWorkspace={(workspaceId) => resolvedBridge?.workspaces.wake(workspaceId).then((r) => { if (r.ok) navigate(`genie://workspace/${workspaceId}`); return r; })}
            chatDrafts={keptDrafts}
            onTyping={typing.onTyping}
            peerTyping={typing.peer}
            workspaceFaults={workspaceFaults}
            onLocateRepo={locateRepo}
            onLocateFolder={locateFolder}
            servable={SERVABLE}
            onShareWorkstation={shares ? () => { setShare({ workspaceId: null, name: remote.state?.host ?? snapshot.workstation?.name ?? 'this workstation', links: null, minted: null, problem: null, busy: false }); readShares(null); } : undefined}
            remote={remote.state?.connected && remote.state.host ? {
                host: remote.state.host, driver: remote.state.driver, driving: remote.state.driving, locked: remote.state.locked,
                viewOnly: remote.state.viewOnly === true, readonly: remote.state.readonly === true, isOwner: remote.state.isOwner,
                lostTo: remote.state.batonLostTo ?? null, onTakeControl: () => { void remote.takeControl(); },
                // Disconnect is the host badge's (Tynn #640), no longer Settings → Remote access.
                onDisconnect: remote.disconnect,
                // The visitor's agents and the ones there (Tynn #1268); never for the owner's own machine.
                ...(remote.agentMail !== undefined && !remote.state.isOwner ? { agentMail: remote.agentMail } : {}),
                // The host's menu and the prompt (Tynn #1108): with full control only; the host refuses its update to anyone else. None for a cloud workstation.
                ...(hostUpdatesFromHere(remote.state) ? {
                    update: { behind: remote.hostUpdate.behind, hostBuild: remote.state.hostBuild ?? null, step: remote.hostUpdate.step, onUpdate: remote.hostUpdate.start },
                    updatePrompt: remote.hostUpdate.offered ? { hostBuild: remote.state.hostBuild ?? null, clientBuild: remote.hostUpdate.ownBuild, step: remote.hostUpdate.step, onUpdate: remote.hostUpdate.start, onDismiss: remote.hostUpdate.dismiss } : null,
                } : {}),
                refusal: remote.state.lastRefusal, needsBaton: remote.state.needsBaton === true, onDismissRefusal: remote.clearRefusal,
            } : null}
            // The host picker's other ways (Tynn #640): a dialog, never the settings page.
            onOpenConnectOther={() => setConnectDialog('other')}
            remoteConnect={{
                state: remote.state, remembered: remote.remembered, onConnect: remote.connect, onDisconnect: remote.disconnect,
                known: remote.known, onForgetHost: remote.forget, onReconnect: remote.returnTo, returnsTo: remote.returnsTo,
                onUpgradeHost: remote.upgradeHost, upgrade: remote.upgrade,
                // Its own window when this Genie can open one (Genie 1's remote.open); else this window connects.
                onOpenHost: (url: string) => openRemoteHost(url, bridge, typeof window === 'undefined' ? undefined : window.genie, (u) => { void remote.connect({ host: u, pin: '', label: '' }); }),
                // A Tynn workstation (Tynn #837): its own window, bound to relay:<id>.
                tynnWorkstations: remote.tynnWorkstations,
                onOpenWorkstation: (w: TynnWorkstationRow) => openRemoteHost(`relay:${w.id}`, bridge, typeof window === 'undefined' ? undefined : window.genie, (u) => { void remote.connect({ host: u, pin: '', label: '' }); }, w.name),
                onOpenLink: () => setConnectDialog('link'),
                onRefresh: remote.reloadTynnWorkstations,
                onRecheck: remote.recheckTynnWorkstations,
                refresh: remote.tynnRefresh,
            }}
            agentOps={agentOps}
            workspaceOps={workspaceOps}
            addPreview={addPreview}
            addBusy={addBusy}
            onConfirmAdd={(path) => confirmAddOnce(() => resolvedBridge?.workspaces.confirmAdd(path))}
            onCancelAdd={() => { setAddPreview(null); setTynnRetry(null); }}
            agentDetail={detail}
            agentResolved={resolved}
            agentProblem={detailProblem}
            listProblem={listProblem ?? undefined}
            chatProblem={chatProblem}
            selectedRowId={selectedRowId}
            chatThread={chatThread}
            onChatWindowLines={setChatLines}
            onChatRetryEarlier={olderChat.retry}
            openedThreads={openedThreads}
            chatSession={chatDetail?.session ?? null}
            entriesOff={switchedOffIds(chatDetail?.agent.codexNotUsed)}
            onPutBackEntry={(agentId, id) => putBackEntry(agentId, id)}
            chatRefusal={chatDetail?.refusalHeld === true ? null : chatDetail?.refusal ?? null}
            pinned={pinned}
            // The chat rides every navigation (#258) — but arriving at ANOTHER workspace moves it to an agent of that
            // workspace (core/chat-scope.ts), so the composer never quietly keeps a project the person left (beta.26).
            onNavigate={(r) => navigate(carryChat(r, parsed, snapshot.agents, openedThreads))}
            features={features}
            listIsHere={listIsHere}
            terminalAsked={terminalAsked}
            onTerminalShown={terminalShown}
            marketplace={resolvedBridge?.marketplace}
            access={remote.state?.connected === true ? undefined : ownWindowBridge()?.access}
            contacts={remote.state?.connected === true ? undefined : ownWindowBridge()?.contacts}
            gapps={resolvedBridge?.gapps}
            pickGappFolder={() => pickFolder('Choose the folder of the app package')}
            onBrowserBounds={(b) => { void (resolvedBridge?.features ?? NO_FEATURES).setBrowserBounds(b); }}
            siteGuest={siteGuestOf(remote.state)}
            sharedSites={sharedSites}
            onFeature={(action) =>
                // Another machine's site opens in THIS machine's browser, through the connection (Tynn #1261).
                (remote.state?.connected ? openSiteHere(action, sharedSites?.sites ?? features.hosting?.sites ?? [], resolvedBridge?.browserWindow) : null) ??
                shownHost.act(action).then((data) => {
                    // A refused or failed toolchain action comes back IN the snapshot and is drawn on its row
                    // (ToolchainSurface); the console keeps its line as well.
                    const refusal = toolchainRefusalOf(action, data);
                    if (refusal) console.error('[genie] feature action refused:', refusal.reason);
                    return { ok: true as const };
                }).catch((error: unknown) => {
                    // A refusal is a fact the surface shows; it is never swallowed. The outcome goes back to the control
                    // that asked (a site row says it, with Retry: genie#1393); the console keeps its line as well.
                    console.error('[genie] feature action refused:', (error as Error).message);
                    return { ok: false as const, reason: refusalReason(error) };
                })
            }
            // The AgentInbox flyout reads its actions' answers (a thread, an attachment) and a send's refusal.
            mailAt={shownAt}
            featureAsk={(action) => shownHost.act(isReadAlone(action) ? { ...action, alone: true } : action)}
            chatSends={chatSends}
            onSend={(id, text, attachments, sendId, machine) => (id ? send(id, text, attachments ?? [], sendId, machine) : Promise.resolve<ChatSendOutcome>({ kind: 'failed', reason: 'No agent to send to.' }))}
            onRestartAndSend={restartAndSend}
            onSendAllKept={sendAllKept}
            sendAll={chatThread && sendAllState?.agentId === chatThread.agentId ? sendAllState.state : null}
            onSwitchToAccount={(accountId, way) => actOnAccounts({ kind: 'switch', id: accountId, ...(way ? { way } : {}) }, 'Switch account')}
            onSwitchNow={(agentId) => accountsAct({ kind: 'move-now', provider: chatAgents.find((a) => a.id === agentId)?.provider ?? 'claude', agentId })}
            onDiscardDraft={discardDraft}
            // Withdraw / Edit a queued message (Tynn #843): the host takes it back, here and from a client window alike.
            onResolveQueued={chatThread && resolvedBridge ? (promptId, action) => resolvedBridge.resolvePrompt(chatThread.agentId, promptId, action) : undefined}
            answeringApproval={answering}
            approvalRefusal={approvalRefusal}
            onAnswerApproval={(id, optionId, note, approval) => { void answerApproval(id, optionId, note ?? '', approval); }}
            onAnswerDeckForm={(item, selections, notes, images) => {
                // The filled form goes to main as one feature action — labels and one note per question; the form shows
                // no overall note. A refusal (a question with neither an option nor a note, a label that is not an
                // option) comes back as the reason and is said beside the Answer button, never only in the console.
                setDeckFormRefusal(null);
                const went = answerGoing(item.id);
                return answerDeckForm(shownHost, item, selections, notes, images).then(() => {
                    went(true);
                    // One the person stopped does not start for it (Tynn #1771): said, with Start beside it.
                    if (item.agentId !== null && stoppedByYouIn(snapshot, item.agentId)) sayOnDock({ kind: 'kept', name: item.agentName, agentId: item.agentId });
                }).catch((error: unknown) => {
                    went(false);
                    // Electron wraps a handler's throw as "Error invoking remote method '<channel>': Error: <reason>".
                    const reason = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
                    console.error('[genie] deck form refused:', reason);
                    setDeckFormRefusal({ itemId: item.id, reason });
                });
            }}
            deckFormRefusal={deckFormRefusal}
            // Answered in the chat, and the request asked instead stands in a notice: it is said there too (Tynn #1332).
            refusedAnswer={approvalRefusal?.next && approvalRefusal.next !== refusedAnswer?.next ? { key: '', reason: approvalRefusal.reason, note: '', next: approvalRefusal.next } : refusedAnswer}
            // What is not an approval says that it is under way at its button, until this is over (Tynn #1285).
            onAnswerDeckItem={(item, optionId, note): void | Promise<void> => {
                // Its page opens in this window; the answer puts the notice away (Tynn #1526).
                if (item.id === KEPT_DISK_DECK_ID && optionId === KEPT_DISK_OPEN_OPTION) navigate(STORAGE_ROUTE);
                const deployment = optionId === DEPLOY_NOTICE_OPEN ? deployNoticeAt(item) : null;
                if (deployment) navigate(workspaceViewRoute(deployment.workspaceId, 'deployment'));
                // The notice stays: the phones are still to be paired (Tynn #1733).
                if (item.id === DEVICES_LOST_DECK_ID && optionId === DEVICES_OPEN_OPTION) { navigate(REMOTE_ACCESS_ROUTE); return; }
                // That terminal comes to the front; it waits until it is answered there (Tynn #1821).
                if (item.terminal !== undefined && item.workspaceId !== null && optionId === SHOW_TERMINAL_OPTION) { setTerminalAsked({ id: item.terminal, workspaceId: item.workspaceId }); navigate(showTerminalRoute(item.workspaceId)); return; }
                if (openedHere(item, optionId, resolvedBridge !== ownBridge, (url) => { window.open(url, '_blank', 'noopener'); })) return;
                // The Deck answers for an agent the route is NOT on, so the id comes from the
                // item rather than from the URL — and the item's id says which channel it takes.
                const route = deckAnswerRoute(item, optionId, note ?? '');
                switch (route.kind) {
                    case 'copy':
                        // Copy the block (Tynn #753): in this window, through main's clipboard; nothing is answered.
                        return copyText(route.text).then((copied) => { if (!copied) setDeckFormRefusal({ itemId: item.id, reason: 'Copy failed' }); });
                    case 'refused':
                        console.error('[genie] deck answer refused:', route.reason);
                        return;
                    case 'feature':
                        setDeckFormRefusal(null);
                        // The host's own work: the button that asked shows it, and why not (Tynn #1616).
                        if (item.press?.option === optionId) return shownHost.act({ kind: 'deck.answer', item, optionId }).then(() => undefined);
                        if (item.source === 'agent-question') {
                            // An approval leaves on the press, and comes back only with the host's refusal (Tynn #1255).
                            sendAnswer(item, note ?? '', shownHost.act({ kind: 'deck.answer', item, optionId, ...(note ? { note } : {}) }).then(() => null, (error: unknown) => {
                                const reason = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
                                console.error('[genie] deck answer refused:', reason);
                                return reason;
                            }));
                            return;
                        }
                        return shownHost.act({ kind: 'deck.answer', item, optionId, ...(note ? { note } : {}) }).then(() => {}).catch((error: unknown) => {
                            // Said on its item, never only in the console (Tynn #600).
                            const reason = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
                            console.error('[genie] deck answer refused:', reason);
                            setDeckFormRefusal({ itemId: item.id, reason });
                        });
                    case 'provider':
                        // It answers the request the item is about, or its agent's one from a host that gives requests no id.
                        sendAnswer(item, note ?? '', answerApproval(route.agentId, optionId, route.note, deckApproval(item)));
                        return;
                }
            }}
            onCloseChat={() => {
                // The close button drops the chat from the ROUTE, which is the one place its subject lives.
                const next = route.replace(/[?&]chat=[^&]*/, '').replace(/[?&]pin=[^&]*/, '');
                navigate(next);
            }}
            councils={resolvedBridge?.councils}
            onChatAgent={(id) => { setChatPick(id); activityLog.see({ agentId: id }); }}
            onOpenAgent={(id) => {
                // OPENING SHOWS IT (q_04ce323c, 2026-11-01): main starts nothing here — a running agent's session is the
                // one shown, a stopped one stays stopped with its Start, and its first message starts it.
                resolvedBridge?.openAgent(id);
                navigate(`genie://agent/${id}?tab=stream`);
            }}
            // Every "+ Add agent" opens the New agent form (Genie 1's); nothing is created until it is filled in.
            onAddAgent={(workspaceId) => setNewAgentFor(workspaceId)}
            {...(resolvedBridge?.workspaces.savePreview && resolvedBridge.workspaces.save ? { onSaveToRepo: (workspaceId: string) => setSaveFor(workspaceId) } : {})}
            {...(cloneOfferCount && cloneOfferCount.count > 0 ? { cloneOffers: { workspaceId: cloneOfferCount.workspaceId, count: cloneOfferCount.count, onOpen: () => setOffersFor(cloneOfferCount.workspaceId) } } : {})}
            onAddWorkspace={previewAdd}
            // The Genie browser window: this machine's sites, or — in a window driving a Tynn workstation — that workstation's.
            onOpenBrowser={resolvedBridge?.browserWindow ? () => resolvedBridge.browserWindow?.open().then((r) => (r.ok ? r : { ok: false as const, reason: r.error })) : undefined}
            addFromGit={addFromGit}
            onAddWorkspaceFromGit={startAddFromGit}
            onCancelAddGit={() => setAddFromGit(false)}
            onPreviewFromGit={importFromGit}
            gitRepos={gitRepos}
            onReloadGitRepos={loadGitRepos}
            onGitGithub={githubAsk}
            onConfirmAddGit={(url, parent) => confirmAddOnce(() => resolvedBridge?.workspaces.confirmAddFromGit(url, parent))}
            // From Tynn (§6.1, Genie 1's): the person's projects first; the one picked goes to the host's folder picker and its plan.
            tynnPick={tynnPick}
            onAddWorkspaceFromTynn={tynnClosed === null ? startAddFromTynn : undefined}
            onPickTynnProject={(projectId) => {
                // Never silent (Tynn #688): progress while the plan is read, then the plan or the failure in words.
                void pickFolder('Where should the Tynn envelope be created? Pick the parent folder', addStart).then((parent) => { if (parent) planTynn(resolvedBridge?.workspaces.previewAddFromTynn ? () => resolvedBridge.workspaces.previewAddFromTynn(projectId, parent) : undefined, projectId, parent); }, sayAddFailed);
            }}
            tynnPlanning={tynnPlanning?.projectId ?? null}
            onRetryAdd={tynnRetry ? () => {
                const { projectId, parent } = tynnRetry;
                planTynn(resolvedBridge?.workspaces.previewAddFromTynn ? () => resolvedBridge.workspaces.previewAddFromTynn(projectId, parent) : undefined, projectId, parent);
            } : undefined}
            onCancelTynnPick={() => setTynnPick(undefined)}
            onConfirmAddTynn={(parent, projectId) => confirmAddOnce(() => resolvedBridge?.workspaces.confirmAddFromTynn(parent, projectId))}
            terminals={resolvedBridge?.terminals ?? NO_TERMINALS}
            files={resolvedBridge?.files}
            // Live site panels — this machine's only (a remote bridge has none).
            sitePanels={resolvedBridge?.sitePanels}
            // Tynn #1103: a site panel's "Open in your browser" goes to this window's host, like a site row's.
            onOpenSiteInYourBrowser={resolvedBridge?.sitePanels ? (host: string, page?: string) => resolvedBridge.features.act({ ...openYours(features.hosting?.sites ?? [], host), ...(page !== undefined ? { page } : {}) }).then(
                () => ({ ok: true as const }), (error: unknown) => ({ ok: false as const, error: refusalReason(error) })) : undefined}
            activity={resolvedBridge?.activity}
            deployment={resolvedBridge?.deploy}
            compliance={resolvedBridge?.compliance}
            onAnswerCompliance={remote.state?.connected === true && !hasFullControl(remote.state) ? undefined : (item, optionId) => answerWaiting(shownHost, item, optionId)}
            tynnBoard={tynnBoardHost}
            tynnClosed={tynnClosed}
            tynnIssues={tynnIssuesHost}
            readCommits={resolvedBridge ? (workspaceId, since) => resolvedBridge.workspaces.commitsSince(workspaceId, since).then((r) => {
                if (r.ok) return r.commits;
                // A workspace with nothing to read is an empty list. Git not answering is a failure the view shows.
                if (r.gitDidNotAnswer) throw new Error(r.reason);
                return [];
            }) : undefined}
            loadToolOutput={resolvedBridge ? (agentId, toolCallId) => resolvedBridge.agents.toolOutput(agentId, toolCallId) : undefined}
            loadAttachment={resolvedBridge ? (agentId, attachmentId) => resolvedBridge.agents.attachment(agentId, attachmentId) : undefined}
            filesWorkspaceId={filesWorkspaceId}
            onToggleFilesPin={toggleFilesPin}
            filesPopped={filesPopped}
            filesWaiting={filesWaiting}
            workspaceGone={workspaceGone}
            onDismissWorkspaceGone={() => setWorkspaceGone(null)}
            dockNotice={dockNotice?.kind === 'held' ? { ...dockNotice, reason: heldForSeveral(dockNotice.reason, waitingWith(dockNotice, snapshot.agents)) } : dockNotice}
            onDismissDockNotice={() => overOnDock((notice) => notice === dockNotice)}
            onFilesDirtyChange={setFilesDirty}
            onPopOutFiles={filesWindows ? (id) => moveFilePanel(() => filesWindows.popOut(id), () => {
                // The route says where the panel is: on this workspace, `?files=detached`.
                if (parsed.surface === 'workspace' && parsed.workspaceId === id && !parsed.detached) navigate(formatRoute({ ...parsed, panel: 'files', file: null, filter: null, detached: true }));
            }, (reason) => sayOnDock({ kind: 'refused', reason, workspaceId: id }), () => (window.location.hash.slice(1) || DEFAULT_ROUTE) === address).then(panelMoved(id)) : undefined}
            onBringBackFiles={(id) => moveFilePanel(() => filesWindows?.bringBack(id), () => {
                if (parsed.surface === 'workspace' && parsed.workspaceId === id && parsed.detached) navigate(formatRoute({ ...parsed, panel: 'files', detached: false }));
            }, (reason) => sayOnDock({ kind: 'refused', reason, workspaceId: id }), () => (window.location.hash.slice(1) || DEFAULT_ROUTE) === address).then(panelMoved(id))}
            onPauseAgent={(agent: string, path: string, why?: 'conflict') => tellAgent(agent, why === 'conflict' ? conflictMessage(path) : pauseMessage(path))}
            onResumeAgent={(agent, path) => tellAgent(agent, resumeMessage(path))}
            // Attachments (§6.4) are the HOST's files, picked over its disk (Tynn #835).
            pickFiles={pickHostPath ? () => pickHostPath({ mode: 'files', title: 'Attach files', initialPath: pickerStart({ workspacePath: workspaceRow?.path ?? null, primaryWorkspace, home: hostHome }) }).then(async (p) => { const paths = Array.isArray(p) ? p : typeof p === 'string' ? [p] : []; await resolvedBridge?.features?.picked?.(paths); return paths; }) : undefined}
            onLater={showAlert}
            updates={resolvedBridge?.updates ?? NO_UPDATES}
            onTynnRecheck={resolvedBridge?.tynnRecheck ? () => resolvedBridge.tynnRecheck?.() : undefined}
            windowChrome={windowChromeOf({ local: ownBridge })}
            // Only for this machine's own host: another machine's host is updated from its own prompt (Tynn #1108).
            clientBuild={resolvedBridge !== undefined && resolvedBridge === ownBridge ? ownBridge.clientBuild ?? null : null}
            // Its wait shows at once and a refusal stays until it is read (Tynn #529, #1230).
            onTakeOver={takeOvers.start}
            takeOvers={takeOvers.asks}
            onDismissTakeOver={takeOvers.dismiss}
            {...(resolvedBridge?.crashReport ? { crashReport: { draft: () => resolvedBridge.crashReport!.draft(), send: (text: string, notes: string) => resolvedBridge.crashReport!.send(text, notes), copy: (text: string) => copyToClipboard({ plain: text }) } } : {})}
            {...(resolvedBridge?.scratchTerminal ? { onOpenScratchTerminal: (workspaceId: string) => resolvedBridge.scratchTerminal!(workspaceId).then((r) => { if (r.ok) openCompanion(r, 'Terminal'); return r; }) } : {})}
            // The Dashboard's broken-row Restart and every Start: the one restart (genie#1238). A refusal is logged, never dropped silently.
            onRestartAgent={startSaid}
            onStopAgent={(agentId) => resolvedBridge?.stopAgent(agentId)}
            onCancelTurn={(agentId, intent) => resolvedBridge?.cancelTurn(agentId, intent)}
            // Stop this call (Tynn #855): a refusal (no process of its own, not running) is said, never dropped.
            onStopToolCall={(agentId, toolCallId) => { void resolvedBridge?.stopToolCall?.(agentId, toolCallId).then((r) => { if (!r.ok) showAlert({ title: 'Stop this call', body: r.reason }); }, () => {}); }}
            onResumeLimit={(agentId) => resolvedBridge?.resumeLimit(agentId)}
            // What it misses can be installed: said under the title bar with the way there, not at the button too (Tynn #1767).
            onProviderLogin={(agentId) => resolvedBridge?.providerLogin(agentId).then((r) => { if (r.ok) openCompanion(r, 'Log in'); else if (r.needs) { takeOvers.signInNeeds(agentId, r.reason, r.needs); return undefined; } return r; })}
            onFixStart={(agentId, fix) => fixStart(agentId, fix, {
                restart: restartOne,
                fresh: (id) => resolvedBridge ? resolvedBridge.agents.restart(id, 'fresh') : Promise.resolve({ ok: false, reason: 'Genie is not connected.' }),
                signIn: (id) => resolvedBridge ? resolvedBridge.providerLogin(id).then((r) => { if (r.ok) openCompanion(r, 'Log in'); return r; }) : Promise.resolve({ ok: false, reason: 'Genie is not connected.' }),
                repair: (id, agreed) => resolvedBridge ? resolvedBridge.agents.repairClaudeConfig(id, agreed) : Promise.resolve({ ok: false, reason: 'Genie is not connected.' }),
                switchOff: (id, agreed) => resolvedBridge ? resolvedBridge.agents.switchOffCodexEntry(id, agreed) : Promise.resolve({ ok: false, reason: 'Genie is not connected.' }),
                act: (action) => shownHost.act(action),
            })}
            // The notice's own answer (Tynn #1251): one button in two places, one way to do it.
            onSaveChat={async (agentId) => {
                const item = (snapshot.deckItems ?? []).find((i) => i.id === `${NOT_SAVED_DECK_PREFIX}${agentId}`);
                if (!resolvedBridge || !item) return { ok: false, reason: resolvedBridge ? 'Try again in a moment.' : 'Genie is not connected.' };
                await resolvedBridge.features.act({ kind: 'deck.answer', item, optionId: SAVE_CHAT_OPTION });
                return { ok: true };
            }}
            onAccountRetry={(agentId) => resolvedBridge?.accountRetry?.(agentId)}
            onMoveNow={(agentId, options) => accountsAct({ kind: 'move-now', provider: chatAgents.find((a) => a.id === agentId)?.provider ?? 'claude', agentId, ...(options?.fresh ? { fresh: true as const } : {}) })}
            onChooseProviderProgram={chooseProviderProgram ?? undefined}
            onStartAgent={startSaid}
            onSafeModeStartAgent={restartOne}
            onSelectRow={setSelectedRowId}
            // The title bar's search icon (left of GApps; the box until beta.65) opens the Command Window (Tynn #757), as Ctrl/Cmd+K does.
            onOpenPalette={() => setPaletteOpen(true)}
            windowScope={windowScope}
        />
        </TakeControlContext.Provider></PinsContext.Provider>
        </SoundCuesContext.Provider>
        <CommandWindow
            // The Command Window jumps across the workstation: not in a workspace window (Tynn #690).
            open={paletteOpen && windowScope.kind === 'workstation'}
            items={paletteItems}
            onClose={() => setPaletteOpen(false)}
            onActivate={(item) => {
                if (item.category === 'workspace') navigate(`genie://workspace/${item.id}`);
                else if (item.category === 'agent') navigate(`genie://agent/${item.id}`);
                else if (item.category === 'action') paletteActions.find((a) => a.id === item.id)?.run();
                else if (item.category === 'prompt') { const prompt = savedPrompts.find((p) => p.id === item.id); if (prompt) sendSavedPrompt(prompt); }
            }}
        />
        {/* The host's password prompt for an elevated step clicked here (Tynn #973): over every page and modal. */}
        <ElevationPrompt elevation={resolvedBridge?.elevation} windowNumber={resolvedBridge?.windowChrome?.number} />
        {/* What's New, once per version (Tynn #762): closing records the version as seen. */}
        {features.whatsNew && look === null && windowScope.kind === 'workstation' ? (
            <WhatsNewWindow
                whatsNew={features.whatsNew}
                clientBuild={resolvedBridge !== undefined && resolvedBridge === ownBridge ? ownBridge.clientBuild ?? null : null}
                onClose={(seen) => { void featureAct({ kind: 'whatsNew.close', version: features.whatsNew!.version, ...(seen ? { seen } : {}) }).then((r) => { if (!r.ok) showAlert({ title: 'What’s new was not recorded as seen', body: r.reason }); }); }}
            />
        ) : null}
        {/* ADD A WORKSPACE (Genie 1's modal). Before the picker, so Browse opens on top of it. */}
        <AddWorkspaceModal
            open={addOpen && windowScope.kind === 'workstation'}
            primaryWorkspace={primaryWorkspace}
            sep={hostSep}
            browseParent={(current) => pickFolder('Choose where the workspace should live', pickerStart({ workspacePath: current, primaryWorkspace, home: hostHome }))}
            create={async (name, parent, remote, tynnProjectId) => {
                const create = resolvedBridge?.workspaces.create;
                if (!create) return { ok: false, reason: 'This Genie cannot create a workspace.' };
                return create(name, parent, remote, tynnProjectId);
            }}
            github={features.integrations?.github ?? null}
            onGithub={githubAsk}
            onCreated={(id) => { navigate(`genie://workspace/${id}`); offerAgentsRef.current(id); }}
            onOpenExisting={openExisting}
            onGit={startAddFromGit}
            onTynn={tynnClosed === null ? startAddFromTynn : undefined}
            tynn={tynnLinkApi}
            onClose={() => setAddOpen(false)}
            onLater={showAlert}
        />
        {/* OPEN EXISTING / IMPORT FROM GIT — Genie 1's four steps; a NEW workspace beside the source. Before the picker, so Browse opens on top. */}
        <AddWorkspaceWizard
            read={wizardRead}
            primaryWorkspace={primaryWorkspace}
            sep={hostSep}
            browseParent={(current) => pickFolder('Choose where the workspace should live', pickerStart({ workspacePath: current, primaryWorkspace, home: hostHome }))}
            build={async (plan, remote) => {
                const build = resolvedBridge?.workspaces.buildEnvelope;
                if (!build) return { ok: false, reason: 'This Genie cannot build a workspace.' };
                return build(plan, remote);
            }}
            github={features.integrations?.github ?? null}
            onGithub={githubAsk}
            registerExisting={async (path) => {
                const register = resolvedBridge?.workspaces.registerExisting;
                return register ? register(path) : { ok: false, reason: 'This Genie cannot add an existing workspace.' };
            }}
            cloneExisting={async (url, parent) => {
                const r = await resolvedBridge?.workspaces.confirmAddFromGit(url, parent);
                if (!r) return { ok: false, reason: 'This Genie cannot clone a workspace.' };
                return r.ok ? { ok: true, id: r.id } : r;
            }}
            discard={(path) => { void resolvedBridge?.workspaces.discardStaged?.(path); }}
            onAdded={(id) => { setWizardRead(null); navigate(`genie://workspace/${id}`); offerAgentsRef.current(id); }}
            onClose={() => setWizardRead(null)}
            onLater={showAlert}
            tynn={tynnLinkApi}
        />
        {saveFor !== null && resolvedBridge?.workspaces.save ? (
            <SaveToRepoDialog
                workspaceName={workspaceLabel(snapshot.workspaces, saveFor)}
                load={loadSavePreview}
                save={(choices) => resolvedBridge.workspaces.save!(saveFor, choices)}
                onTrust={() => resolvedBridge.features.act({ kind: 'workspace.trust', workspaceId: saveFor, workspacePath: snapshot.workspaces?.find((w) => w.id === saveFor)?.path ?? '' })}
                onClose={() => setSaveFor(null)}
            />
        ) : null}
        {offersFor !== null && resolvedBridge?.workspaces.applyOffer ? (
            <OffersDialog
                workspaceName={workspaceLabel(snapshot.workspaces, offersFor)}
                load={loadCloneOffers}
                apply={(offerId) => resolvedBridge.workspaces.applyOffer!(offersFor, offerId)}
                trust={() => resolvedBridge.features.act({ kind: 'workspace.trust', workspaceId: offersFor, workspacePath: snapshot.workspaces?.find((w) => w.id === offersFor)?.path ?? '' })}
                onChanged={(count) => setCloneOfferCount({ workspaceId: offersFor, count })}
                onClose={() => setOffersFor(null)}
            />
        ) : null}
        {newAgentFor !== null && resolvedBridge ? (
            <NewAgentModal
                workspaceName={workspaceLabel(snapshot.workspaces, newAgentFor)}
                start={newAgentStart}
                onCreate={async (input) => {
                    const r = await resolvedBridge.addAgent(newAgentFor, input);
                    if (r.ok) navigate(`genie://agent/${r.id}?tab=settings`);
                    return r.ok ? { ok: true as const } : r;
                }}
                onClose={() => setNewAgentFor(null)}
            />
        ) : null}
        {/* "IT CAME WITH AGENTS" (Add workspace parity item 6): over the workspace an add just opened. */}
        {resolvedBridge?.workspaces.adoptAgent ? (
            <ImportedAgentsModal
                shown={cameWith ? { workspaceId: cameWith.workspaceId, name: workspaceLabel(snapshot.workspaces, cameWith.workspaceId), path: snapshot.workspaces?.find((w) => w.id === cameWith.workspaceId)?.path ?? null, agents: cameWith.agents } : null}
                api={{ adopt: (workspaceId, name, accepted) => resolvedBridge.workspaces.adoptAgent!(workspaceId, name, accepted) }}
                onClose={() => setCameWith(null)}
            />
        ) : null}
        {pickerAsk && resolvedBridge?.host ? (
            <HostPathPicker
                mode={pickerAsk.opts.mode}
                title={pickerAsk.opts.title}
                initialPath={pickerAsk.opts.initialPath}
                extensions={pickerAsk.opts.extensions}
                listDir={(path) => resolvedBridge.host!.listDir(path)}
                mkdir={resolvedBridge.host.mkdir ? (parent, name) => resolvedBridge.host!.mkdir!(parent, name) : undefined}
                onPick={(p) => { pickerAsk.resolve(p); setPickerAsk(null); }}
                onCancel={() => { pickerAsk.resolve(null); setPickerAsk(null); }}
            />
        ) : null}
        {/* A move this window started, while its workspace is hibernated for the copy and so in no page (Tynn #1133). */}
        <MoveWorkspaceFollowers />
        {share && shares && windowScope.kind === 'workstation' ? (
            <ShareWorkspaceModal
                workspaceName={share.name}
                workstation={share.workspaceId === null}
                links={share.links}
                minted={share.minted}
                problem={share.problem}
                busy={share.busy}
                onClose={() => setShare(null)}
                onMint={mintShare}
                onRevoke={(link) => {
                    // The row shows where its Revoke stands (ShareWorkspaceForm); the list is read again after it.
                    const forWorkspace = share.workspaceId;
                    return shares.revoke(link.id).then((r) => {
                        if (r.ok) setShare((s) => (s && s.workspaceId === forWorkspace ? { ...s, minted: s.minted?.id === link.id ? null : s.minted } : s));
                        readShares(forWorkspace);
                        return r;
                    });
                }}
            />
        ) : null}
        {windowScope.kind === 'workstation' ? connectingTo : null}
        </PutAwayContext.Provider></ShownComputerContext.Provider>
        </PanelHostContext.Provider>
        </PluginEditorsContext.Provider>
        </HostPathPickerContext.Provider>
        </OnlyLookProvider>
    );
}
