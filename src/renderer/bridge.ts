import type { TerminalPlace } from '../core/terminal-names.js';
import type { FilesWaiting } from '../core/unsaved-files.js';
import type { ApprovalAnswered } from '../core/approval-answering.js';
import type { ComplianceBridge } from '../core/compliance-view.js';
import type { DeployBridge } from '../core/deploy-page.js';
import type { SecurityAbout } from '../core/security-notices.js';
import type { ApplyWhen, BudgetDecision, DeletePlan, SwitchDecision } from '../core/agent-ops.js';
import type { FilesViewEvent, FilesViewWant } from '../core/local-files-watch.js';
export type { FilesViewEvent, FilesViewWant } from '../core/local-files-watch.js';
import { localSession, type LocalProtocolControl, type WorkspaceProtocolKey } from './local-session.js';
import type { BoardActionInput, BoardLiveSignal, BoardScope, TynnBoardHost } from '../core/tynn-board.js';
import type { TynnPage, TynnPageActionInput, TynnPageQuery, TynnTabHost } from '../core/tynn-pages.js';
import type { IssueActionInput, IssueFilters, TynnIssuesHost } from '../core/tynn-issues.js';
import type { Headroom } from '../core/headroom.js';
import type { AccountKeyRequest, KeepKeyResult } from '../core/account-key.js';
import type { AccountsSnapshot } from '../core/accounts-view.js';
import type { AccountsAction, AccountsActResult } from '../core/account-settings.js';
import type { WorkspacePulse } from '../core/view-requests.js';
import type { ModelChoices } from '../core/provider-models.js';
import type { NeedsTool } from '../core/provider-program.js';
import type { AgentPermissions } from '../core/identity.js';
import type { IssueWatchPrefs, IssueWatchSetting } from '../core/issue-watch.js';
import type { Attachment } from '../core/prompt-content.js';
import type { AgentRow, Fidelity } from '../core/dashboard-view.js';
import type { TynnContent, TynnOwner, TynnProject } from '../core/tynn.js';
import type { ImportedAgent } from '../core/agent-adoption.js';
import type { WiderSettings } from '../core/shared-agent-settings.js';
import type { Diagnosis, FolderKind, PlanStep } from '../core/workspace-model.js';
import type { DeckItem, SignalState } from '../core/deck.js';
import type { RailWorkspace, Surface } from '../core/rail-view.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from './features.js';
import type { TynnNetworkBridge } from './relay-transport.js';
import type { DeviceLinkBridge } from './remote-session.js';
import type { AppInboxCardState } from './components/AppInboxCard.js';

/** The workspace card's local-only door to the host's app keys. */
export interface AppInboxBridge {
    state(workspaceId: string): Promise<{ ok: true; state: AppInboxCardState } | { ok: false; reason: string }>;
    createKey(workspaceId: string, name: string): Promise<{ ok: true; id: string; name: string; token: string; state: AppInboxCardState } | { ok: false; reason: string }>;
    revokeKey(workspaceId: string, keyId: string): Promise<{ ok: true; state: AppInboxCardState } | { ok: false; reason: string }>;
    source(workspaceId: string, op: 'rotate' | 'revoke' | 'allow', kind: 'site' | 'process', id: string): Promise<{ ok: true; text: string; state: AppInboxCardState } | { ok: false; reason: string }>;
}
/** The migrated owner operations; outgoing channel and window capabilities remain native until P5. */
export interface LocalOwnerBridge {
    appInbox: AppInboxBridge;
    /** Since 2f-2 (Tynn #941) the whole device link is the window's session's: a channel to another machine is genie-host's. */
    deviceLink: DeviceLinkBridge;
    tynnNetwork: Pick<TynnNetworkBridge, 'workstations' | 'shares' | 'open' | 'onOpenStep' | 'send' | 'close' | 'onMessage' | 'onClosed' | 'openBrowser' | 'browserSites' | 'agentMail'>;
}
import type { LiveSession } from '../core/roster.js';
import type { WhoHasAccessApi } from '../core/who-has-access.js';
import type { ContactsBridge } from '../core/contacts-page.js';
import type { MarketplaceApi } from '../core/marketplace.js';
import type { GAppsApi } from '../core/gapps.js';
import type { TakeOverProbe } from '../core/observed.js';
import type { TimedEvent } from '../core/stream-view.js';
import { AgentDetailViews } from '../core/agent-push-wire.js';
import type { MailLike } from '../core/chat-view.js';
import type { TreeNode } from '../core/files-panel.js';
import type { BytesResult, BytesWriteResult, FileOpResult, FilesState, OpenResult, WriteResult } from '../main/files-host.js';
import type { ExportResult } from '../main/file-export.js';
import type { RepoEntry } from '../core/repo-registry.js';
import type { RepoCommit } from '../core/commits.js';
import type { EnvelopePlan } from '../core/envelope-plan.js';
import type { Published, RemoteChoice } from '../core/agi-remote.js';
import type { RepoListing } from '../core/github.js';
import type { ToolOutputReply } from '../core/tool-row-bound.js';
import type { AttachmentReply } from '../core/thread-store.js';
import type { OlderAsk, OlderReply } from '../core/older-chat.js';
import type { SourceRead } from '../main/envelope-wizard-host.js';
import type { CloneOffer } from '../core/clone-offers.js';
import type { SaveChoices, SavePreviewReply, SaveReply } from '../core/workspace-save.js';

export type CloneOffersReply = { ok: true; offers: CloneOffer[]; trusted: boolean } | { ok: false; reason: string };

/**
 * THE RENDERER'S ONLY WINDOW ONTO THE MAIN PROCESS.
 *
 * One narrow, declared surface. The renderer never reaches for `ipcRenderer` directly and
 * never holds a Node capability: the preload script implements exactly this interface over
 * `contextBridge` and nothing else crosses.
 *
 * ## Push, never poll
 *
 * `subscribe` is a subscription, not a timer. A dashboard that polls is a dashboard that is
 * wrong for up to its interval, and with thirty agents it is also a dashboard that reads the
 * session registry a hundred times a minute to learn nothing. The main process owns the
 * registry and says when it changed.
 *
 * ## `null` crosses the bridge intact
 *
 * Every nullable field on `AgentRow` and `RailWorkspace` means *"Genie cannot see this"*, and
 * the bridge must not helpfully coalesce one to a zero on the way through. The rule only
 * works if it holds end to end — a `?? 0` anywhere in the IPC layer silently converts "we
 * have not looked" into "we looked and it was none", and the UI has no way to tell.
 */
export interface GenieSnapshot {
    agents: readonly AgentRow[];
    /** Genie's own agent's row (not a workspace agent): the Dashboard's first group. Absent/`null` = none. */
    osAgent?: AgentRow | null;
    /**
     * `null` until the store has actually been read.
     *
     * **Not `[]`.** The two are different claims and they get different surfaces: an empty
     * array means Genie looked and this machine has no workspaces, which is a first run and
     * deserves an invitation; `null` means nobody has looked yet, which deserves a skeleton.
     *
     * This distinction was missing for exactly one commit, and the Dashboard's brand-new
     * first-run state rendered "Nothing is being worked on yet" before the bridge had
     * answered — a confident claim about a machine nobody had asked. An older test caught it.
     */
    workspaces: readonly RailWorkspace[] | null;
    /** Known folders only: consumed exclusively by the sidebar's explicit Show hibernated control. */
    hibernatedWorkspaces?: readonly { id: string; path: string; name: string; asleep: true;
        /** Where it stands among all of them, awake or not: its address keeps its number (core/address.ts `addressed`). Absent: an older host. */
        place?: number | undefined }[];
    /**
     * The attention band, or `null` until the queue has been read.
     *
     * The rail's badge count is DERIVED from this rather than carried beside it. Two numbers
     * for one fact is how a badge ends up saying 3 while the Deck shows 2, and the badge is
     * the thing people trust enough not to check.
     */
    deckItems: readonly DeckItem[] | null;
    signals: SignalState;
    /** `null` until the workstation has been read — never a default `healthy: false`. */
    workstation: { name: string; healthy: boolean } | null;
    /** genie-host's safe mode (Tynn #386): the banner on every window. Absent/`null` = not known (no host, an older one). */
    safeMode?: import('../core/safe-mode.js').SafeModeView | null;
    /** genie-host ended a hung window and started this one (Tynn #386): the notice, not safe mode. Absent/`null` = none. */
    hangNotice?: import('../core/crash-record.js').HangNotice | null;
    /** This window's page ended and was brought back (Tynn #386): when, why, its last memory. */
    rendererNotice?: import('../core/renderer-notice.js').RendererNotice | null;
}

/**
 * One agent's full state — what the Agent view needs.
 *
 * Fetched per agent rather than carried in the snapshot: a ledger is thousands of rows, and
 * pushing every agent's to every renderer on every event would send the whole estate's
 * history down the wire to redraw one line.
 */
export interface AgentDetail {
    agent: { id: string; name: string; workspaceId?: string | undefined; provider: string; fidelity: Fidelity; cwd: string; raisesApprovals?: boolean | null | undefined; dailyBudgetUsd?: number | null; /** Its app wake cap in force (Tynn #1053): turns an hour an app's mail may give it, or no limit. */ appWakeCap?: number | 'unlimited'; mode?: 'automated' | 'manual'; accessScope?: 'none' | 'self' | 'specific' | 'all'; /** Chosen agents who may message it (Tynn #526). */ accessAgents?: readonly string[]; /** Autonomous (Tynn #801). */ autoApprove?: boolean; manageTabs?: boolean; /** May drive pages (browser rebuild step 7). */ drivePages?: boolean; /** Its MCP servers (Tynn #628): switched off, and ever reported. */ mcpOff?: readonly string[]; mcpSeen?: readonly string[]; /** On for it over its workspace's default; and that default. */ mcpOn?: readonly string[]; workspaceMcpOff?: readonly string[]; /** The MCP servers of its workspace's apps it is given (Tynn #1033). Absent = the host cannot. */ appMcp?: readonly { readonly name: string; readonly address: string }[]; /** What it does not use of Codex's own files (Tynn #1246). */ codexNotUsed?: readonly import('../core/codex-not-used.js').CodexNotUsed[]; /** Its skills switched off (Tynn #1114). */ skillsOff?: readonly string[]; issueWatch?: IssueWatchPrefs; permissions?: AgentPermissions; /** The model CHOSEN for it; `null` = the provider's default. The one IN USE is `session.model`. */ model?: string | null; /** The persona file, workspace-relative (`.agents/<name>/AGENT.md`); `null` when the record names none. */ instructions?: string | null };
    /** `null` when the agent is registered but not running. Not an error. */
    session: LiveSession | null;
    rows: readonly TimedEvent[];
    /**
     * `rows` are not yet the agent's conversation (Tynn #659): its host is still reading or sending them. The chat keeps
     * the rows it last showed for this agent, or draws loading — never its mail rows alone. Absent = whole (an older host).
     */
    rowsPending?: boolean | undefined;
    /** Said by this page alone (Tynn #1748): `rows` are the newest of a chat it had no room for (renderer/agent-detail.ts); the rest is on its way. */
    rowsKept?: boolean | undefined;
    /** How many of the ledger's rows are before `rows`: a phone is sent a window on it (Tynn #1260). Absent = not said. */
    rowsBefore?: number | undefined;
    /** The agent's recent AgentInbox mail with other agents (its chat shows each as a system row); absent = not read. */
    comms?: readonly MailLike[] | null | undefined;
    turns: number;
    /** `null` when the provider reports no cost. codex reports none — so there is no row. */
    cost: number | null;
    /** Why a start was refused, if one was. Reported, never swallowed. */
    refusal: string | null;
    /** `refusal` is a hold (Tynn #1159, core/start-refused.ts): drawn as progress. Absent, as from an older host: a refusal. */
    refusalHeld?: boolean | undefined;
    /** Its provider's CLI says it is signed out (Tynn #698): Log in is offered beside Start. Absent = not known to be. */
    providerSignedOut?: boolean | undefined;
    /** What is the matter with its Tynn key on that machine (Tynn #1289). Absent = nothing, or an older host. */
    tynnKey?: import('../core/tynn-key-state.js').TynnKeyState | undefined;
    /** How its settings stand with Tynn (Tynn #1005); absent = nothing to say, or an older host. */
    tynnSync?: import('../core/agent-sync-state.js').AgentSyncView | undefined;
    /** The provider's recent stderr, oldest first — the process-ended block's log. Absent from an older host = nothing known. */
    log?: readonly string[] | undefined;
    /**
     * The live Take Over window's probe (§4.2 Observed): the TUI's terminal id, when it started, when it last printed,
     * its output bursts. `null` or absent = no Take Over — the agent is declared. The same probe the Dashboard row reads.
     */
    takeOver?: TakeOverProbe | null;
}

/** The feature channel a window still owns, named ONCE. Preload and main import this; neither retypes a string. */
export const FEATURE_CHANNELS = {
    /** The renderer reports where the browser box is, so main can place the WebContentsView over it. */
    browserBounds: 'genie:features-browser-bounds',
} as const;

/** The Dashboard lanes' feeds (beta.33 item 10). */
export interface ActivityBridge {
    feeds(workspaceId: string): Promise<Readonly<Record<string, import('../core/activity-feed.js').ActivityFeed>>>;
    subscribe(onFeed: (feed: import('../core/activity-feed.js').ActivityFeed) => void): () => void;
}

/**
 * THE ACTIVITY HISTORY, GENIE-HOST'S (Tynn #1139): the Dashboard's Activity tab and every cue the window draws read this.
 * `list` is the host's log as this person has seen it; `see` marks rows seen for this person, on the host; `clear` takes rows off
 * this person's Activity list there, or says why it did not; `subscribe` hears
 * that the log changed (and once as it binds, after a reconnect too), and the window reads it again. Absent = no host to
 * ask: the window draws no history and claims none.
 */
export interface ActivityLogBridge {
    list(): Promise<import('../core/sound-cues.js').SoundCues | null>;
    see(what: import('../core/activity-log.js').ActivitySee): Promise<boolean>;
    clear(ids: readonly string[]): Promise<import('../core/activity-log.js').ActivityCleared>;
    subscribe(onChange: () => void): () => void;
    /** The test VMs' door (GENIE_PAGE_PROBE): an action or an alert handed to genie-host's recorder, as a real one is. */
    probe?(input: { readonly action: unknown } | { readonly alert: unknown }): Promise<boolean>;
}

/** The councils page over a host (Tynn #867): its reads throw what the host refuses them with. */
export interface CouncilsBridge {
    /** `more`: that council with more of its finished proposals. */
    overview(more?: import('../core/council-page.js').MoreFinished | null): Promise<import('../core/council-page.js').CouncilsView | null>;
    proposal(council: string, ref: string): Promise<import('../core/council-page.js').ProposalView | null>;
    act(action: import('../core/council-page.js').CouncilAction): Promise<import('../core/council-page.js').CouncilAnswer>;
    /** Told once as it binds, and at each change. */
    subscribe(onChange: () => void): () => void;
}

/** What is pinned for the person, over a host (Tynn #1611). `list` answers null where the host shows none: an older one, or a link to one workspace. */
export interface PinsBridge {
    list(): Promise<import('../core/pins.js').PinsView | null>;
    act(action: import('../core/pins.js').PinAction): Promise<import('../core/pins.js').PinAnswer>;
    /** Told once as it binds, and at each change. */
    subscribe(onChange: () => void): () => void;
}

export interface GenieBridge {
    councils?: CouncilsBridge;
    pins?: PinsBridge;
    /** Who has access to this machine (Tynn #1292): this machine's own window only. */
    access?: WhoHasAccessApi;
    /** Whom this machine is in contact with (Tynn #1555): its own window only. */
    contacts?: ContactsBridge;
    /** The host's activity history (Tynn #1139). */
    activityLog?: ActivityLogBridge;
    /** What applies in a workspace, its answers and its open questions (Tynn #518): the host's, on every machine. */
    compliance?: ComplianceBridge;
    /** Where a workspace runs (Tynn #883): the host's, on every machine. */
    deploy?: DeployBridge;
    /** The host's password prompt for an elevated step this client clicked (Tynn #973). Absent = this client is never asked. */
    elevation?: import('../core/elevation.js').ElevationBridge;
    /** The admitted local window's Marketplace; absent on a remote bridge. */
    marketplace?: MarketplaceApi;
    /** The admitted local window's GApp store actions; absent on a remote bridge. */
    gapps?: GAppsApi;
    /** This window's local connection status; absent when connected to another host. */
    localProtocol?: LocalProtocolControl;
    /** A known remote host in its own window (Genie 1's remote.open, Tynn #819). Host-only: absent on a remote bridge. */
    remoteWindows?: {
        open(url: string, name?: string | null): Promise<void>;
        /** This window comes up, minimized or not: its notice on the desktop was pressed (Tynn #1817). */
        toFront?(): Promise<void>;
        /** A notice on the desktop: somebody waits to be let in on the machine of this window. Main holds it, so it goes with the window (Tynn #1817). */
        waitsNotice?(id: string, title: string, body: string): void;
        waitsNoticeOff?(id: string): void;
        /** The one that was pressed. */
        onWaitsPressed?(listener: (id: string) => void): () => void;
        /** The request whose notice of this computer's own was pressed, main window only (Tynn #1817). */
        onAskPressed?(listener: (id: string) => void): () => void;
        onReconnectAsked?(listener: () => void): () => void;
        /** Tells main whether this window's connection is over for good and it says why (Tynn #1587). */
        connectionOver?(over: boolean): void;
        /**
         * TAKE OVER FROM ANOTHER MACHINE (Tynn #529 part A): a Take Over window HERE on that host's terminal. Main keeps the
         * ticket for the window it opens, never in its URL or title; that window reads it once (`takeOverTicket`).
         */
        openTakeOver?(url: string, terminalId: string, ticket: string, name?: string | null, route?: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** This Take Over window's ticket, read once; `null` when there is none (or it was read already). */
        takeOverTicket?(): Promise<string | null>;
    };
    /** What the person has written in a question on the Dashboard and not sent, kept on this device (Tynn #1250; main/question-draft-store.ts). */
    questionAnswers?: import('./kept-answers.js').AnswersPort;
    /** What is typed in a form and not saved, kept on this device (Tynn #1287). A preload before it has none. */
    formDrafts?: import('./kept-forms.js').FormsPort;
    /** What was sent and its host does not have yet, kept on this device (Tynn #1718; main/unsent-store.ts). A preload before it has none. */
    unsentMessages?: import('../core/unsent.js').UnsentPort;
    /** Workbooks read in a process of their own (Tynn #1660; main/workbook-reads.ts). Absent in a browser. */
    workbooks?: import('../core/workbook-read.js').WorkbookReader;
    /** What is typed in a file and not saved, kept on this device (Tynn #1360; main/unsaved-file-store.ts). */
    unsavedFiles?: import('./kept-files.js').UnsavedFilesPort;
    /**
     * THE CONNECTED MACHINE'S QUESTIONS IN THIS MACHINE'S QUESTION WINDOW (Tynn #726; main/remote-questions.ts). `report`:
     * this window drives `host`, whose Deck is `items` (an empty list takes it back). `onAct`: answer or Dismiss one through
     * the host's own features.act; the handler's outcome is what the question window says. Host-only: absent on a remote bridge.
     */
    remoteQuestions?: {
        report(host: string, items: readonly import('../core/deck.js').DeckItem[]): void;
        onAct?(handler: (action: FeatureAction) => Promise<{ ok: true } | { ok: false; reason: string }>): () => void;
    };
    /**
     * Every chat's unsent draft, kept by THIS machine's main so it survives a restart and a reload (genie#1261,
     * main/chat-draft-store.ts). Host-only: absent on a remote bridge — a remote host's agents are not this machine's.
     */
    chatDrafts?: import('../core/chat-draft-keeper.js').ChatDraftsPort;
    /** Live site panels (beta.35 item 36, step 5): main places each site panel's page over its box. Host-only. */
    /**
     * EVERY AGENT'S ACTIVITY FEED (beta.33 item 10) — what the workspace Dashboard's lanes draw. `feeds` reads a
     * workspace's agents' feeds once; `subscribe` hears each agent's feed when its session changes (pushed by the host,
     * never polled). Absent = no host to ask: the lanes draw what the snapshot says and claim nothing more.
     */
    activity?: ActivityBridge;
    sitePanels?: {
        /** May this site load, with its store routed? The page itself is a <webview> the window holds (site-webview-layer.ts). */
        prepare(host: string): Promise<{ ok: true } | { ok: false; error: string; locked?: boolean }>;
        restart(): Promise<void>;
        openWindow(host: string): Promise<void>;
        popOut(panelKey: string, host: string): Promise<void>;
        popBack(panelKey: string): Promise<void>;
        popped(): Promise<ReadonlyArray<{ readonly panelKey: string; readonly host: string }>>;
        onPoppedBack(listener: (panelKey: string) => void): () => void;
    };
    /** The Genie browser window (beta.35 item 36): this machine's Genie sites. Host-only: absent on a remote bridge. */
    /** `hosts`: the `.gen` names of the workstation a remote window is driving (main decides which browser by the window). */
    /** The sites a share link gives its guest (Tynn #1261); absent on this machine's own windows. */
    sharedSites?: import('./shared-sites-view.js').SharedSitesBridge;
    /** `newWindow`: in a new window of the browser, whatever is open (Tynn #1078). */
    browserWindow?: { open(address?: string, hosts?: readonly string[], newWindow?: boolean): Promise<{ ok: true } | { ok: false; error: string }> };
    /** One folder of the HOST this window drives (Tynn #835) — what every file and folder picker reads. */
    host?: { listDir(path: string): Promise<import('../main/host-fs.js').HostListing>; /** The folder picker's New folder: `name` made inside `parent` on the host. */ mkdir?(parent: string, name: string): Promise<import('../main/host-fs.js').HostMade>; /** The host's home folder: a picker's last-resort start — the REMOTE's on a remote host (Tynn #527). */ home?(): Promise<string> };
    /** The Tynn network (Tynn #837): the workstations Tynn lists, and a channel to one over the relay. Desktop only. */
    /** Other machines, dialled by the host (P3.4 cut e). A window holds a channel and addresses, and never a token. */
    deviceLink?: DeviceLinkBridge;
    tynnNetwork?: TynnNetworkBridge;
    /** A workspace's Apps and scripts (genie#1345): keys are this host's, so a remote bridge has none. */
    appInbox?: AppInboxBridge;
    /**
     * THE FEATURE SURFACES — knowledge, flows, hosting, toolchain, settings, browser (the AgentInbox is a flyout, beta.33 item 19).
     * One snapshot, pushed on change; one `act` that applies a person's action in main and
     * answers with the next snapshot, or rejects with the refusal's reason.
     */
    features: {
        snapshot(): Promise<FeatureData>;
        subscribe(onChange: (data: FeatureData) => void): () => void;
        act(action: FeatureAction): Promise<FeatureData>;
        /** Where the browser surface's box is, in window coordinates; sent on mount and resize, never polled. */
        setBrowserBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<void>;
        /** An alert's own sound file as a data URL, by its setting key (`sound_question`); `null` when it cannot be read. */
        soundData(key: string): Promise<string | null>;
        /**
         * Tell main what the host's own file picker just picked (genie#1354): an AgentInbox send attaches only such paths.
         * Only the host's own window has it; a remote window does not, and its sends attach uploaded bytes instead.
         */
        picked?(paths: readonly string[]): Promise<void>;
    };

    /** The current snapshot. Resolves once; changes arrive through `subscribe`. */
    snapshot(): Promise<GenieSnapshot>;
    /** Called whenever the main process's view of the world changes. Returns an unsubscribe. */
    /** `onProblem`: why the agents and workspaces shown are not kept up any more, and `null` once they are again (Tynn #1260: another machine's). */
    subscribe(onChange: (snapshot: GenieSnapshot) => void, onProblem?: (reason: string | null) => void): () => void;

    /** One agent's detail, or `null` for an id that is not registered. */
    agentDetail(agentId: string): Promise<AgentDetail | null>;
    /** Changes to one agent. Separate from `subscribe` so a ledger is not broadcast. */
    /** `onProblem`: why what is shown is not kept up any more, and `null` once it is again (Tynn #1260: another machine's). */
    subscribeAgent(agentId: string, onChange: (detail: AgentDetail | null) => void, onProblem?: (reason: string | null) => void): () => void;

    /** The host asking the window to go somewhere (the tray's Settings…). Absent on a remote bridge: a remote window is not this host's tray. */
    onNavigate?(onRoute: (route: string) => void): () => void;
    /** This separate window was asked for again (Tynn #1312): it goes to that page if nothing typed is lost. Absent on a remote bridge. */
    onShowPage?(onRoute: (route: string) => void): () => void;
    /**
     * An agent acted in a workspace (genie#1265): the window marks the workspace and pulses its row — it never navigates
     * (core/view-requests.ts). Absent on a remote bridge for now: the host's own window shows it.
     */
    onWorkspacePulse?(onPulse: (pulse: WorkspacePulse) => void): () => void;
    /** What an agent just did (Tynn #766 C), for its sound. Absent on a remote bridge for now: the host's own window plays it. */
    onAction?(onAction: (action: { agentId: string | null; kind: string; to?: string; id?: string; ids?: readonly string[]; workspaceId?: string; terminalId?: string; agentName?: string; sound?: string; title?: string; body?: string; times?: unknown; outcome?: unknown; retry?: unknown; about?: unknown; card?: boolean; alerts?: readonly SecurityAbout[]; context?: string; from?: string; station?: string; person?: boolean; forPerson?: boolean }) => void): () => void;
    /** Each provider's rate limit for the Dashboard header, buffered in main; the current ones at once, then each change. */
    onHeadroom?(onHeadroom: (limits: Readonly<Record<string, Headroom>>) => void): () => void;

    /** OPEN (show) the agent: starts nothing (q_04ce323c) — its first message or Start does. */
    openAgent(agentId: string): void;
    /** "Stop agent" — END the session: the provider tree goes, and the capacity slot frees. Not the turn's Stop. */
    stopAgent(agentId: string): void | Promise<{ ok: true } | { ok: false; reason: string }>;
    /**
     * `Stop this turn` (the chat's context line, the Agent view's header): the CURRENT TURN ends, the agent keeps
     * running (prism-acp's turn cancel). `ok: true` = the provider was asked; `reason` names why nothing was stopped —
     * `no-turn`, `not-running`, `unsupported` (this agent cannot stop a turn; it was not killed instead) or `refused`.
     */
    /** `intent`: `stop` (Stop this turn, the default) latches the agent until the person acts; `interrupt` (Interrupt and send) does not. */
    cancelTurn(agentId: string, intent?: 'stop' | 'interrupt'): Promise<{ ok: true } | { ok: false; reason: string }>;
    /** `Stop this call` (Tynn #855): ONE running tool call ends — its own processes — and the turn goes on, the agent told. */
    stopToolCall?(agentId: string, toolCallId: string): Promise<{ ok: true; ended: number } | { ok: false; reason: string }>;
    /** `Resume now`: the agent's provider login, held for its rate limit, opens at once (Tynn #794). */
    resumeLimit(agentId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    /** `Log in to <provider>` for a signed-out agent: the provider's own login, in a window of its own on this machine. */
    providerLogin(agentId: string): Promise<SignInResult>;
    /**
     * SWITCH ACCOUNT, one click (Tynn #482): the provider's own login in its one home, in a window with the steps. How it came out
     * arrives as an `account-switch` action. Absent on an older host.
     */
    /** `choose`: the account the person pressed Switch on, named in the login's steps (Tynn #483). */
    switchAccount?(provider: string, choose?: string): Promise<SignInResult>;
    /** Every known account with its readings, and the standing switch offers (Tynn #483); `null` while the host cannot answer. */
    accounts?(): Promise<AccountsSnapshot | null>;
    /** That the accounts changed on the other machine this window shows (Tynn #1285). Absent on this machine's own: it hears `onAction`. */
    onAccountsChanged?(listener: () => void): () => void;
    /** Rename or forget a known account (Tynn #484); a refusal comes back as its reason. */
    accountsAct?(action: AccountsAction): Promise<AccountsActResult>;
    /** An API key for an account (Tynn #1452), for the host's keychain: in no action, and in no answer. Absent on an older host. */
    keepAccountKey?(request: AccountKeyRequest, key: string): Promise<KeepKeyResult>;
    /** Not now on a switch offer (Tynn #481): it goes, and is not made again in that window. */
    dismissSwitchOffer?(id: string): Promise<boolean>;
    /** Try again for an agent whose ACCOUNT the provider paused: every agent on that login comes back. Absent on an older host. */
    accountRetry?(agentId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    /**
     * `ok: false` = not sent; the renderer KEEPS the text (and its files) as an undelivered draft (§4.4). `reason` says
     * why when the host knows (a file the provider cannot take); absent = the agent is not running.
     */
    /** `sendId`: the window's id for it, which its row then carries (Tynn #1718). */
    prompt(agentId: string, text: string, attachments?: readonly Attachment[], sendId?: string): Promise<{ ok: boolean; reason?: string; held?: true; /** Its answer never came: it may have arrived (Tynn #1718). */ lost?: true }>;
    resolvePrompt(agentId: string, promptId: string, action: import('../core/prompt-delivery.js').PromptAction): Promise<{ ok: true } | { ok: false; reason: string }>;
    /**
     * Answer a parked approval, with the PROVIDER'S own option id.
     *
     * The id goes back over the wire verbatim and the main process checks it against the
     * request before sending it on — the renderer is not trusted to produce a valid one, and
     * a provider receiving an option it never offered is a protocol error at best.
     *
     * The host's reply ENDS the answer's flight (core/approval-answering.ts): `ok` = the session resolved the request;
     * a refusal names its reason (nothing parked, an option not offered, the agent not running) and the card says it.
     * Fire-and-forget left the card locked on a refusal nobody saw (the owner, 2026-10-22).
     *
     * `request`: the one the card shows (Approval.request), so that one is answered (Tynn #1332); `null` = its host gave none.
     */
    answerApproval(agentId: string, optionId: string, note: string, request: string | null): Promise<ApprovalAnswered>;
    /** The New agent form's answer (renderer/components/NewAgentModal.tsx): created, or the host's refusal in words. */
    addAgent(workspaceId: string, input: { name: string; purpose: string; provider: string }): Promise<{ ok: true; id: string } | { ok: false; reason: string }>;
    /**
     * TAKE OVER — open the agent's TUI in a terminal in a NEW window (§1). The main process
     * opens the terminal in the agent's workspace and the window on it; Genie then only
     * watches. The answer says whether it opened and which terminal, or why not.
     */
    /** From another machine (Tynn #529 part A) the answer also carries the ticket for this machine's Take Over window. */
    takeOver(agentId: string): Promise<{ ok: true; terminalId: string; ticket?: string; route?: string; started?: boolean } | { ok: false; reason: string; needs?: NeedsTool }>;

    /** The safe-mode banner's crash report (Tynn #386 part 4): never sent until the person presses Send. Absent = remote. */
    crashReport?: {
        draft(): Promise<{ text: string }>;
        send(text: string, notes: string): Promise<import('./components/SafeModeBanner.js').CrashReportAnswer>;
    };

    /**
     * THE HEADER'S TERMINAL BUTTON (Tynn story #378): a throwaway shell in the workspace, in a NEW window; closing the
     * window ends it and nothing of it is kept. Absent = this window cannot open one (a remote window).
     */
    /**
     * Keep the .exe for a provider hidden behind a batch wrapper (Tynn #577): a path on the HOST's disk, picked with the
     * window's host-disk picker; genie-host writes it (providers.chooseProgram, the owner's; #897 2c-3). Every window.
     */
    chooseProviderProgram?(provider: string, path: string): Promise<{ ok: true } | { ok: false; reason?: string }>;
    /** The workspace's throwaway shell, genie-host's (terminals.scratch; #897 2c-4); another machine's answer carries its ticket. */
    scratchTerminal?(workspaceId: string): Promise<{ ok: true; terminalId: string; route?: string; ticket?: string } | { ok: false; reason: string }>;
    /** A workspace's terminals view in a NEW window (Tynn #706, the Dashboard's windows column). Absent = this window cannot open one (a remote window). */
    popOutTerminals?(workspaceId: string): Promise<void>;

    /** WORKSPACE OPERATIONS (§6.1). Add is preview-then-confirm: nothing is written before the plan was shown. */
    workspaces: {
        /** The folder picker on the host, then the classification and plan. Writes nothing. */
        /** The plan for adding `path` — a folder picked in the window over the host's disk (Tynn #835). */
        previewAdd(path: string): Promise<{ ok: true; path: string; kind: FolderKind; steps: PlanStep[] } | { ok: false; reason: string }>;
        confirmAdd(path: string): Promise<{ ok: true; id: string; kind: FolderKind; stamped: { from: string | null; backup: string } | null } | { ok: false; reason: string }>;
        /** A NEW workspace (Genie 1's): Genie makes <parent>/<slug>.agi, the envelope and its first commit. Refusals come before any write. */
        /** Optionally linked to one of the person's Tynn projects: its id, looked up in Tynn's own list on the host (parity 5). */
        create?(name: string, parent: string, remote?: RemoteChoice, tynnProjectId?: string): Promise<{ ok: true; id: string; path: string; published?: Published } | { ok: false; reason: string }>;
        /** Add from a git URL (§6.1): the host picks the parent folder; the plan comes back BEFORE any clone. */
        previewAddFromGit(url: string, parent: string): Promise<{ ok: true; source: 'git'; url: string; parent: string; path: string; kind: FolderKind; steps: PlanStep[] } | { ok: false; reason: string }>;
        confirmAddFromGit(url: string, parent: string): Promise<{ ok: true; id: string; kind: FolderKind; stamped: { from: string | null; backup: string } | null } | { ok: false; reason: string }>;
        /**
         * OPEN EXISTING FOLDER (Add workspace parity item 7, Genie 1's wizard): an envelope already, or what the folder is.
         * Reads only. Optional so a host without the wizard answers with a refusal.
         */
        readSource?(path: string): Promise<SourceRead>;
        /** IMPORT FROM GIT: the clone lands in a staging folder and is read like a folder. */
        stageFromGit?(url: string): Promise<SourceRead>;
        /** An existing envelope, added as it is. */
        registerExisting?(path: string): Promise<{ ok: true; id: string } | { ok: false; reason: string }>;
        /** The wizard's plan: a NEW `<slug>.agi` with the repos as submodules and the knowledge copied; the source untouched. */
        buildEnvelope?(plan: EnvelopePlan, remote?: RemoteChoice): Promise<{ ok: true; id: string; path: string; published?: Published } | { ok: false; reason: string }>;
        /** A cancelled import's staging clone, removed. Nothing else is ever removed. */
        discardStaged?(path: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** IMPORT FROM GIT's browser (Add workspace parity item 8): the repositories the host's GitHub sign-in reaches. */
        githubRepos?(): Promise<RepoListing>;
        /** From Tynn (§6.1): the signed-in person's projects, to pick from (Genie 1's "your Tynn projects"); `added` = already a workspace here, by its id. */
        tynnProjects(): Promise<{ ok: true; host: string; projects: TynnProject[]; added?: Record<string, string> } | { ok: false; reason: string }>;
        /** Who a new Tynn project may belong to (Genie 1's Owner field; Add workspace parity item 5). Optional: an older host has none. */
        tynnOwnerOptions?(): Promise<{ ok: true; owners: TynnOwner[] } | { ok: false; reason: string }>;
        /** A Tynn project created from the optional picker (Genie 1's "New project"), in the project list's shape. */
        createTynnProject?(input: { name: string; slug: string; owner: { kind: TynnOwner['kind']; id: string } | null }): Promise<{ ok: true; project: TynnProject } | { ok: false; reason: string }>;
        /** "It came with agents" (Add workspace parity item 6): the `.agents/*` this workspace has not registered. Optional: an older host has none. */
        importedAgents?(workspaceId: string): Promise<{ ok: true; agents: ImportedAgent[]; inTynn?: import('../core/agent-adoption.js').SharedOnly[]; archived?: import('../core/agent-archive.js').ArchivedAgent[]; /** Tynn did not say. */ unanswered?: true } | { ok: false; reason: string }>;
        /** One archived in Tynn, back for everyone, its files too where this computer has them (Tynn #1275). Optional: an older host has none. */
        restoreAgent?(workspaceId: string, remoteId: string): Promise<import('../core/agent-archive.js').ArchiveAnswer>;
        /** One deleted here that is not archived in Tynn yet: taken back, archived all the same, or left. */
        settleLeaving?(workspaceId: string, id: string, choice: import('../core/agent-archive.js').LeavingChoice): Promise<import('../core/agent-archive.js').ArchiveAnswer>;
        /** Adopt one: registered from its AGENT.md, which is read and never rewritten. `accepted`: the shared settings taken with it (Tynn #1274); `note`: what was not. */
        adoptAgent?(workspaceId: string, name: string, accepted?: WiderSettings): Promise<{ ok: true; id: string; name: string; note?: string; settingsNote?: string } | { ok: false; reason: string }>;
        /** The CHOSEN project: the parent picked on the host, then the plan before anything is written. */
        previewAddFromTynn(projectId: string, parent: string): Promise<{ ok: true; source: 'tynn'; project: TynnProject; host: string; parent: string; path: string; kind: FolderKind; content?: TynnContent; steps: PlanStep[] } | { ok: false; reason: string; workspaceId?: string }>;
        confirmAddFromTynn(parent: string, projectId: string): Promise<{ ok: true; id: string; kind: FolderKind; stamped: { from: string | null; backup: string } | null } | { ok: false; reason: string }>;
        hibernate(workspaceId: string): Promise<{ ok: true; asleep: true; handoffs: { landed: string[]; missing: string[] } } | { ok: false; reason: string }>;
        wake(workspaceId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** Forgets the workspace and its agents. The folder on disk is never touched. */
        remove(workspaceId: string): Promise<{ ok: true; agentsForgotten: number; path: string; folderUntouched: true } | { ok: false; reason: string }>;
        /** The repo registry (§6.1): the envelope's repos[]; the host repo cannot be removed. */
        listRepos(workspaceId: string): Promise<{ ok: true; repos: RepoEntry[] } | { ok: false; reason: string }>;
        /** THE TYNN TAB (genie#1295): the workspace's OWN Tynn project's board at a scope — there is no project argument. Optional: an older host has none. */
        tynnBoard?(workspaceId: string, scope: BoardScope): ReturnType<TynnBoardHost['read']>;
        /** One action on that board, by the workspace-UX contract's id (`task.start`, `story.move`…). */
        tynnBoardAction?(workspaceId: string, input: BoardActionInput): ReturnType<TynnBoardHost['act']>;
        /** The tab's other pages (WIP, …), read whole, of the same project. Optional: an older host has none. */
        tynnPage?(workspaceId: string, page: TynnPage, query: TynnPageQuery): ReturnType<NonNullable<TynnTabHost['page']>>;
        /** One write on a page of the tab (row H1: the Home's Details save). Optional: an older host has none. */
        tynnPageAction?(workspaceId: string, input: TynnPageActionInput): ReturnType<NonNullable<TynnTabHost['pageAct']>>;
        /** Row B4: what changed on that board since a cursor. Optional: an older host (and a remote one) has none. */
        tynnBoardChanges?(workspaceId: string, scope: BoardScope, cursor: string, ids: readonly string[]): ReturnType<NonNullable<TynnBoardHost['changes']>>;
        /** Row B4: follow that board (its live state and rings) until the answer is called. */
        tynnBoardWatch?(workspaceId: string, listener: (signal: BoardLiveSignal) => void): () => void;
        /** Row I1, the Tynn tab's Issues: the workspace's OWN project's issue queue under the page's filters. Optional: an older host has none. */
        tynnIssues?(workspaceId: string, filters: Partial<IssueFilters>): ReturnType<TynnIssuesHost['read']>;
        /** One action on that queue, by the workspace-UX contract's id (`issue.create`, `issue.resolve`…). */
        tynnIssueAction?(workspaceId: string, input: IssueActionInput): ReturnType<TynnIssuesHost['act']>;
        /** What changed in that queue since a cursor. Optional: an older host (and a remote one) has none. */
        tynnIssueChanges?(workspaceId: string, filters: Partial<IssueFilters>, cursor: string, ids: readonly string[]): ReturnType<NonNullable<TynnIssuesHost['changes']>>;
        /** Follow that queue (its live state and rings) until the answer is called. */
        tynnIssuesWatch?(workspaceId: string, listener: (signal: BoardLiveSignal) => void): () => void;
        /** Row F1: follow the workspace's Features page (its own channel) until the answer is called. Optional: an older or remote host has none. */
        tynnFeaturesWatch?(workspaceId: string, listener: (signal: BoardLiveSignal) => void): () => void;
        addRepo(workspaceId: string, input: { name: string; path: string }): Promise<{ ok: true; slug: string } | { ok: false; reason: string }>;
        removeRepo(workspaceId: string, slug: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** "Locate repo" on a Dashboard group fault: the host asks for the folder (inside the envelope) and moves the manifest's path. */
        locateRepo(workspaceId: string, slug: string, path: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }>;
        /** "Locate folder" on a workspace whose folder is not there (host split P7): the host's registry is told where it is. Optional: an older host has none. */
        relocate?(workspaceId: string, path: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }>;
        /** Move workspace (Tynn #1133), on the host: what the dialog shows before Move. Optional: an older host has none. */
        movePreview?(workspaceId: string, destination: string): Promise<import('../core/workspace-move.js').MovePreview>;
        /** Start the move on the host; it answers once it has started. */
        move?(workspaceId: string, destination: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** The workspace's last move, running or ended; `status: null` when none since the host started. */
        moveStatus?(workspaceId: string): Promise<{ ok: true; status: import('../core/workspace-move.js').MoveStatus | null } | { ok: false; reason: string }>;
        /** Cancel the running move (Tynn #1140): it rolls back as a failure does. Optional: an older host has none. */
        moveCancel?(workspaceId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** The commits in the workspace's repos since a moment, newest first — git's own account (an observed agent's index). */
        commitsSince(workspaceId: string, sinceMs: number): Promise<{ ok: true; commits: readonly RepoCommit[] } | { ok: false; reason: string; gitDidNotAnswer?: boolean }>;
        /** "Remove stale lock" on a red repo chip: unlinks `index.lock` only when it is stale; refuses with the reason otherwise. */
        removeRepoLock(workspaceId: string, slug: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** This workspace's effective values for the workspace-scoped settings and which keys it overrides (§6.1). */
        /** `newAgent`: what the New agent window starts on (Tynn #1635); absent from an older host. */
        settings(workspaceId: string): Promise<{ ok: true; values: Record<string, boolean | string>; overridden: string[]; newAgent?: import('../core/agent-create.js').NewAgentStart } | { ok: false; reason: string }>;
        setSetting(workspaceId: string, key: string, value: boolean | string): Promise<{ ok: true } | { ok: false; reason: string }>;
        resetSetting(workspaceId: string, key: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** A workspace's settings changed in main (an agent's tabs, beta.35 item 36). Absent on a remote bridge. */
        onSettingsChanged?(listener: (workspaceId: string) => void): () => void;
        /** Ops projects (§6.1): which other workspaces this one governs; known ids only, never itself. */
        setGoverns(workspaceId: string, childIds: readonly string[]): Promise<{ ok: true; governs: string[] } | { ok: false; reason: string }>;
        /** Genie 1's default agent: one of this workspace's agents, or `null` for none. */
        setDefaultAgent(workspaceId: string, agentId: string | null): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** One MCP server on or off as this workspace's default for its agents (Tynn #628). */
        setMcpServer(workspaceId: string, name: string, on: boolean): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** Its colour (genie#1300), written to its project.json as `appearance.color`. Optional: an older host has none. */
        setColor?(workspaceId: string, color: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** Save to repo (Tynn #756): fetch, then what a save would write, what teammates changed and what conflicts. Optional: an older host has none. */
        savePreview?(workspaceId: string): Promise<SavePreviewReply>;
        /** Write the preview's files, with each conflict settled by `choices`. Never commits. */
        save?(workspaceId: string, choices: SaveChoices): Promise<SaveReply>;
        /** What a clone's repo brings that this machine does not have yet (Tynn #756): listed, and one applied (a new one only). */
        cloneOffers?(workspaceId: string): Promise<CloneOffersReply>;
        applyOffer?(workspaceId: string, offerId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    };

    /** AGENT OPERATIONS (§6.2). Each answers with what happened or why not; nothing is silent. */
    agents: {
        /** Graceful resumes the same thread and REFUSES when it cannot; fresh discards it on purpose. */
        restart(agentId: string, kind: 'graceful' | 'fresh'): Promise<{ ok: true; kind: 'graceful' } | { ok: true; kind: 'fresh'; discarded: string | null } | import('../core/start-refused.js').StartRefused>;
        /** Claude Code's damaged .claude.json (Tynn #1226): `null` asks what would be done; with that plan's `agreed`, it is done. */
        repairClaudeConfig(agentId: string, agreed: string | null): Promise<import('../core/claude-config-repair.js').ClaudeConfigRepair>;
        /** The damaged entry of its workspace's .codex/config.toml (Tynn #1246): asked and done as that one; and an entry put back as it was, by its id. */
        switchOffCodexEntry(agentId: string, agreed: string | null): Promise<import('../core/codex-not-used.js').CodexSwitchOff>;
        putBackCodexEntry(agentId: string, id: string): Promise<import('../core/codex-not-used.js').CodexPutBack>;
        /** What a delete WOULD do — shown before the person confirms. Touches nothing. */
        previewDelete(agentId: string, outcome: 'unmount' | 'delete', alsoRemoveFrom: readonly string[]): Promise<{ ok: true; plan: DeletePlan } | { ok: false; reason: string }>;
        /** `handoff`: ask a running agent for a handoff first; the call returns once it lands or the bounded wait ends. */
        delete(agentId: string, outcome: 'unmount' | 'delete', alsoRemoveFrom: readonly string[], handoff?: boolean): Promise<{ ok: true; plan: DeletePlan } | { ok: false; reason: string }>;
        switchDriver(agentId: string, to: string): Promise<SwitchDecision>;
        setBudget(agentId: string, dailyLimitUsd: number | null): Promise<{ ok: true; decision: BudgetDecision } | { ok: false; reason: string }>;
        /** Its app wake cap (Tynn #1053): a whole number of wakes an hour, or `unlimited`. The host checks it and refuses in words. */
        setAppWakeCap(agentId: string, cap: number | 'unlimited'): Promise<{ ok: true } | { ok: false; reason: string }>;
        diagnose(agentId: string): Promise<{ ok: true; diagnosis: Diagnosis } | { ok: false; reason: string }>;
        /**
         * A tool row's WHOLE output (Tynn story #386): the window holds a 16 KB preview; the host keeps the rest beside the
         * ledger and answers it, bounded, when a person opens the row. A call with none kept is a refusal with a reason.
         */
        toolOutput(agentId: string, toolCallId: string): Promise<ToolOutputReply>;
        /**
         * ONE IMAGE A THREAD KEPT (Tynn #642): what a sent message's pill shows on hover, read from the host when the pill
         * asks — never with the thread. Named by the message row's `attachmentRefs`.
         */
        attachment(agentId: string, attachmentId: string): Promise<AttachmentReply>;
        /** Whether an agent was deleted for good (Tynn #1718). Not `ok` = its machine cannot tell. Optional: an older host has none. */
        gone?(agentId: string): Promise<{ ok: true; gone: boolean } | { ok: false; reason: string }>;
        /** A page of the agent's messages from before its ledger (Tynn #1252), when the chat scrolls back to them. Optional: an older host has none. */
        olderMessages?(agentId: string, ask: OlderAsk): Promise<OlderReply>;
        /** What this window's composer on an agent holds now (Tynn #730): relayed to the other windows on it. Optional: an older host has none. */
        typing?(agentId: string, text: string, source: string): Promise<unknown>;
        /** What another window on an agent is typing (Tynn #730, core/typing-mirror.ts). */
        onTyping?(listener: (event: import('../core/typing-mirror.js').TypingEvent) => void): () => void;
        /** Mode is wording for the agent (§6.2), not a permission boundary. */
        setMode(agentId: string, mode: 'automated' | 'manual'): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** The agent's own half of who may message it (§6.4). */
        setAccessScope(agentId: string, scope: 'none' | 'self' | 'all'): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** Chosen agents who may message it (Tynn #526); `null` turns the choice off. */
        setAccessAgents(agentId: string, ids: readonly string[] | null): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** Autonomous (its services/processes/sites/terminals actions run without asking, recorded) or asked (Tynn #801). */
        setAutoApprove(agentId: string, on: boolean): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** May manage the workspace's tabs (beta.35 item 36). */
        setManageTabs(agentId: string, on: boolean): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** May drive pages (browser rebuild step 7). */
        setDrivePages(agentId: string, on: boolean): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** One MCP server on or off for this agent (Tynn #628); it applies at the agent's next session start. */
        setMcpServer(agentId: string, name: string, on: boolean): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** One app's MCP server given to this agent or taken away (Tynn #1033); it applies at its next session start. */
        setAppMcp(agentId: string, change: import('../core/app-mcp.js').AppMcpChange): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** What the apps of its workspace serve now. */
        appMcp(agentId: string): Promise<import('../core/app-mcp.js').AppMcpView | { ok: false; reason: string }>;
        /** One skill on or off for this agent (Tynn #1114): kept on its record, applied at its next session start. */
        setSkill(agentId: string, name: string, on: boolean): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** A new Tynn key for an agent whose key on the host no longer works (Tynn #1289); `revokeUnused`: the button that says it revokes the unused one first. Optional: an older host has none. */
        renewTynnKey?(agentId: string, revokeUnused: boolean): Promise<import('../core/tynn-key-state.js').RenewTynnKeyAnswer>;
        /** Whose value of a setting it is, the host's or Tynn's (Tynn #1005); `seen`: Tynn's as the page showed it. Optional: an older host has none. */
        settleTynnSync?(agentId: string, choice: import('../core/agent-sync-state.js').SyncChoice | import('../core/agent-sync-state.js').WaitChoice | 'anew', key: import('../core/agent-sync-state.js').SyncKey | null, seen: string): Promise<import('../core/agent-sync-state.js').SyncAnswer>;
        /** What the agent hears from IssueWatch (Tynn #806). */
        setIssueWatch(agentId: string, setting: IssueWatchSetting): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** What a Claude agent may do: all tools, ask before shell commands, or edits only. Refused for a Codex agent. */
        /** `apply`: when the change takes effect on a running agent (`applyWhen`); absent from an older host. */
        setPermissions(agentId: string, permissions: AgentPermissions): Promise<{ ok: true; apply?: ApplyWhen } | { ok: false; reason: string }>;
        /** The model the agent starts with (any provider); `null` = the provider's default. Applies when it next starts. */
        setModel(agentId: string, model: string | null): Promise<{ ok: true; apply?: ApplyWhen } | { ok: false; reason: string }>;
        /**
         * The provider's own models for the agent's picker (prism-acp 0.22): the running session's when it can say, else
         * the provider's CLI asked once and kept; `refresh` asks again. Optional: an older host has none.
         */
        models?(agentId: string, refresh?: boolean): Promise<ModelChoices | { ok: false; reason: string }>;
    };

    /**
     * TERMINALS — for shells, builds, services and hosted sites. **No agent has one.**
     *
     * Keyed by WORKSPACE, never by agent: there is no way to express "a terminal for this
     * agent" through this contract, which is the renderer's half of the one rule. Output and
     * exits are pushed; the renderer holds them in `workspace-view.ts` and hands the buffer to
     * `fancy-term`'s controlled `output` prop.
     */
    terminals: {
        open(
            workspaceId: string,
            options: { cols: number; rows: number; command?: string },
        ): Promise<{ id: string; pid: number; shell: string; scrollback: string }>;
        write(id: string, data: string): void | Promise<void>;
        resize(id: string, cols: number, rows: number): void | Promise<void>;
        close(id: string): void | Promise<void>;
        /** Open terminals in one workspace — so a window that reloads can re-attach (§6.5). */
        list(workspaceId: string): Promise<readonly ({ id: string; pid: number; shell: string } & TerminalPlace)[]>;
        /**
         * JOIN a running terminal (§6.5 multi-attach): its scrollback so far; the live bytes follow on `onData`. Null when it is
         * gone or not this workspace's. `null` for the workspace means "whichever it is in" — the host's OWN windows may; a remote
         * connection always names the workspace, because that is what its scope is checked against.
         */
        attach(workspaceId: string | null, id: string): Promise<{ id: string; pid: number; shell: string; scrollback: string } | null>;
        onData(listener: (id: string, data: string) => void): () => void;
        onExit(listener: (id: string, exitCode: number) => void): () => void;
    };

    /**
     * THE FILE PANEL (§4.3) — one per workspace. Reads are confined to the workspace root in main;
     * refusals come back in words. `onChange` is a push from the host's watcher, never a poll.
     */
    files: {
        /** The workspace tree without .git or node_modules; `null` for an unknown workspace. */
        tree(workspaceId: string): Promise<readonly TreeNode[] | null>;
        /** ONE folder's direct children (`''` = the root), listed when the panel opens it; `null` outside the workspace. Absent on an older host. */
        children?(workspaceId: string, dir: string): Promise<readonly TreeNode[] | null>;
        open(workspaceId: string, path: string): Promise<OpenResult>;
        /** A media file's BYTES, for the Files panel's viewer (an image read as text is not the image). Absent on an older host. */
        readMedia?(workspaceId: string, path: string): Promise<BytesResult>;
        /** The file as of the last commit — `Show diff` on a change nobody reported. Absent on a bridge with no host files. */
        lastCommitted?(workspaceId: string, path: string): Promise<string | null>;
        state(workspaceId: string): Promise<FilesState | null>;
        /**
         * A VIEW'S SUBSCRIPTION to a workspace's disk changes (the host split, P2.2): held while the view is shown, let go
         * with the returned function. The host watches a workspace only while some view holds one. `want` asks for git too —
         * the tree's colours (`git`) or repos' status (`repos`) — computed once per batch on the host and pushed here, so a
         * view never runs git per batch itself. Absent on a bridge with no host files.
         */
        subscribe?(workspaceId: string, want: FilesViewWant, listener: (event: FilesViewEvent) => void): () => void;
        /** Once per batch of changes on disk (genie#921), with the paths that changed — absent from a host before batching.
         *  LISTEN only: a view that needs changes holds a `subscribe` too, or nothing watches for it. */
        onChange(listener: (workspaceId: string, paths?: readonly string[]) => void): () => void;
        /** Write against the sha that was read; a changed file comes back as a conflict, never overwritten (§4.3). */
        write(workspaceId: string, path: string, text: string, expectedSha: string | null): Promise<WriteResult>;
        /**
         * A PLUGIN EDITOR'S BYTES (beta.33 item 14), naming the plugin whose editor holds the file: the host lets them move
         * only for an enabled plugin's own claimed and declared types. Absent on a bridge with no host files.
         */
        readBytes?(workspaceId: string, pluginId: string, path: string): Promise<BytesResult>;
        /** Git's state of every changed file, for the tree's colours (beta.33 item 15). Absent on a bridge with no host files. */
        gitStatus?(workspaceId: string): Promise<Readonly<Record<string, 'modified' | 'added' | 'deleted' | 'untracked'>>>;
        writeBytes?(workspaceId: string, pluginId: string, path: string, base64: string, expectedSha: string | null): Promise<BytesWriteResult>;
        /** Right-click (Tynn #841): open with the host OS's own app / show in its file manager. Absent where this window is
         *  not the host (a window driving another machine) — those act on the host's screen. */
        openExternal?(workspaceId: string, path: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        reveal?(workspaceId: string, path: string): Promise<{ ok: true } | { ok: false; reason: string }>;
        /** Export… (genie#1264; a folder as a .zip, genie#1288): main opens the OS save dialog and streams the file to the place picked on THIS machine; the
         *  bytes never cross here. `canceled` = the person closed the dialog. Absent where this window has no host files. */
        export?(workspaceId: string, path: string): Promise<ExportResult>;
        /** The tree's file operations (Tynn #844), confined to the workspace and never overwriting; Delete goes to the host's
         *  trash. Absent on a bridge whose host does not offer them — the menu then does not either. */
        /** A PHONE'S UPLOAD into a folder of the workspace (genie#1346): chunked over the socket, confined and capped on the
         *  host, never overwriting. `onProgress` hears the bytes sent so far. Only a phone's remote bridge has it. */
        upload?(workspaceId: string, dir: string, name: string, bytes: Uint8Array, onProgress?: (sent: number, total: number) => void): Promise<FileOpResult>;
        create?(workspaceId: string, path: string, kind: 'file' | 'folder'): Promise<FileOpResult>;
        rename?(workspaceId: string, from: string, to: string): Promise<FileOpResult>;
        duplicate?(workspaceId: string, path: string): Promise<FileOpResult>;
        trash?(workspaceId: string, path: string): Promise<FileOpResult>;
        /** The popped-out panels (§4.3): host-only windows, so a remote bridge has none of this. */
        windows?: {
            popOut(workspaceId: string): Promise<void>;
            bringBack(workspaceId: string): Promise<void>;
            list(): Promise<readonly string[]>;
            onChange(listener: (popped: readonly string[]) => void): () => void;
            /** The plugins' documents that are not saved, which keep their window open (Tynn #1312, core/unsaved-files.ts). */
            unsaved: {
                /** The documents in this window that would be lost with it, which keep it open. Answers before it returns: a window that closes has no time to wait. */
                hold(workspaceId: string, paths: readonly string[]): void;
                /** This window was asked to close and stayed open for them. */
                onAsked(listener: (workspaceId: string) => void): () => void;
                stay(workspaceId: string): void;
                waiting(): Promise<readonly FilesWaiting[]>;
                onWaiting(listener: (waiting: readonly FilesWaiting[]) => void): () => void;
            };
        };
    };

    /**
     * UPDATES — §7. The main process owns the state machine (`UpdateHost`); the renderer only
     * asks and shows. Nothing downloads without `download()`, nothing installs without
     * `install()`, and both answer honestly when refused: `false` / `null`, never a silent
     * no-op. `install` answers with the §7.2 teardown report — what had to be stopped — before
     * the app quits to apply.
     */
    /** The native window buttons drawn over the title bar (Windows / Linux); absent in a browser or on a phone. */
    windowChrome?: {
        readonly overlay: boolean;
        setOverlayColors(color: string, symbolColor: string): Promise<boolean>;
        /** What the buttons were last painted with; `null` before the first paint. */
        current(): Promise<{ color: string; symbolColor: string } | null>;
        /** Which window this is, as Windows knows it; `null` elsewhere (main/window-number.ts). */
        number?(): Promise<string | null>;
    } | undefined;
    /** Whether the system's notice of what needs the person, after Do Not Disturb, is this window's to show: one for all windows (main/one-notice.ts). `since`: when it began to show that computer. */
    oneNotice?(at: string, inFront: boolean, since: number): Promise<boolean>;
    /** Whether this window plays an alert's sound, or has the system say it: one for all windows of a computer (main/one-notice.ts, Tynn #1841). */
    oneAlert?(ask: { readonly what: 'sound' | 'notice'; readonly event: string; readonly lasting: boolean; readonly inFront: boolean }): Promise<boolean>;
    /** This WINDOW's own track build, whichever Genie it reads; null when no launcher started it (Tynn #1129). */
    readonly clientBuild?: string | null | undefined;
    /** Ask Tynn again who is signed in (`tynn.recheck`): the way out of "Genie is too old for Tynn" (Tynn #1106). */
    tynnRecheck?(): Promise<void>;
    updates: {
        state(): Promise<UpdateState>;
        subscribe(onChange: (state: UpdateState) => void): () => void;
        check(): Promise<UpdateState>;
        download(): Promise<boolean>;
        install(): Promise<{ report: string } | null>;
        /** The wait of a quit or an update ends now; `cancel-moves`: only the workspace moves it waits for (Tynn #1778). */
        forceDrain?(how?: 'cancel-moves'): Promise<boolean>;
        /** Read the release notes again when what is held is empty, unavailable or partial (UpdateHost.refreshNotes). */
        notes?(): Promise<UpdateState | null>;
        /** Under the launcher (L6): its Updates window opened (a local window's only); `false` = not opened. */
        openLauncher?(): Promise<boolean>;
        /** This is a cloud workstation (Tynn #1567): its update is started on tynn.ai, and none of the above is offered. */
        onTynn?(): boolean;
    };

    /**
     * THE OFFICIAL PANELS' HOST CALLS (beta.33 item 14), by workspace: the Repository panel's git (each the person's own
     * click) and the ArtBoard. Absent on a bridge with no host (a window driving another machine): the panels say so.
     */
    repo?: {
        call(op: 'list' | 'status' | 'diff' | 'stage' | 'unstage' | 'commit' | 'branch' | 'push' | 'pull' | 'tagOptions' | 'tag', workspaceId: string, rel: string, a?: unknown, b?: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>;
    } | undefined;
    artboard?: {
        read(workspaceId: string): Promise<import('../core/artboard.js').ResolvedBoard>;
        /**
         * The person's action on the board: a verdict, a pin, or (genie#847) `delete` one item, `clear-decided` / `clear-all` /
         * `clear-everything` (postId ''), or `restore` a cleared entry (postId = its .trash id). A clear answers with how many
         * items it moved and the .trash entry that holds them, for Undo.
         */
        review(workspaceId: string, postId: string, verdict: 'approved' | 'rejected' | 'pin' | 'unpin' | 'delete' | 'clear-decided' | 'clear-all' | 'clear-everything' | 'restore', comment: string): Promise<{ ok: true; delivered: boolean; cleared?: number; trashId?: string | null } | { ok: false; error: string }>;
    } | undefined;

    /**
     * A QUESTION'S NAMED FILES AND ITS ARTBOARD VISUALS (the question window's drawer and gallery; Tynn #912, 2f-1), read by
     * the host from its own Deck and the question's workspace: which named files are there (`null` = not known), one of
     * them, and its visuals. Every client's wire bridge has it.
     */
    questions?: {
        files(id: string, paths: string[]): Promise<string[] | null>;
        file(id: string, path: string): Promise<{ ok: true; path: string; text: string } | { ok: true; path: string; media: import('../core/question-media.js').QuestionMedia } | { ok: false; reason: string }>;
        visuals(id: string): Promise<{ ok: true; posts: import('../core/artboard.js').DisplayPost[] } | { ok: false; reason: string }>;
    };

    /** A phone's upload (§6.8): only the remote bridge has it — the desktop picks files natively. */
    uploads?: {
        sendFile(to: string, text: string, name: string, base64: string): Promise<{ ok: true; messageId: string } | { ok: false; reason: string }>;
    };
}

/** Mirror of `src/main/updater.ts`'s state, crossed as-is — every unknown is `null`. */
export interface UpdateState {
    /** Under the launcher (Tynn #1058 L6): how many updates it has ready. Absent = no launcher (the old pill and screen). */
    launcher?: { ready: number };
    phase: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'error';
    version: string | null;
    percent: number | null;
    error: string | null;
    checkedAt: number | null;
    /** Explicit check intent from the host; omitted for background checks and successful answers. */
    userInitiated?: boolean;
    /** What is in the update (core/update-notes.ts): `null` = fetching, `'unavailable'` = offline. */
    changelog?: import('../core/update-notes.js').UpdateChangelog | 'unavailable' | null;
    /** Restart to install, as it goes (genie#1201): the restart screen's progress. */
    installing?: { step: 'waiting' | 'agents' | 'processes' | 'restarting'; agents: number; left: number; reason?: 'upgrade' | 'quit'; waiting?: readonly { id: string; name: string }[]; deadline?: number; interrupted?: readonly { id: string; name: string }[] };
}

/** The updates bridge when there is no bridge: idle forever, every action refused. */
export const NO_UPDATES: GenieBridge['updates'] = {
    state: () => Promise.resolve({ phase: 'idle', version: null, percent: null, error: null, checkedAt: null }),
    subscribe: () => () => {},
    check: () => Promise.resolve({ phase: 'idle', version: null, percent: null, error: null, checkedAt: null }),
    download: () => Promise.resolve(false),
    install: () => Promise.resolve(null),
};

/**
 * Which surfaces this build can actually render.
 *
 * Exported from here because both the shell and the rail read it, and the rail's rows are
 * DERIVED from it — see `railSurfacesFor`. Two lists would drift, and the failure is silent in
 * both directions: a row that navigates nowhere, or a surface nothing points at.
 *
 * **Add a surface in the commit that makes it render, never before.**
 */
/** No main process (tests, the live check): first-paint data, and actions refused out loud. */
export const NO_FEATURES: GenieBridge['features'] = {
    snapshot: async () => EMPTY_FEATURES,
    subscribe: () => () => {},
    act: async () => { throw new Error('no main process to act on'); },
    setBrowserBounds: async () => {},
    soundData: async () => null,
};

export const SERVABLE: readonly Surface[] = ['dashboard', 'mail', 'agent', 'workspace', 'takeover', 'files', 'flow', 'knowledge', 'flows', 'councils', 'hosting', 'settings', 'browser'];

/**
 * The terminal bridge when there is NO bridge — a render test, or `App` before `window.genie`
 * exists. Every call is a no-op and every list is empty, which is the honest answer: nothing
 * is opened, nothing is written, nothing is claimed. Never a fake terminal.
 */
export const NO_FILES: GenieBridge['files'] = {
    tree: () => Promise.resolve(null),
    children: () => Promise.resolve(null),
    open: (_w, path) => Promise.resolve({ ok: false as const, path, error: 'no files host is attached' }),
    state: () => Promise.resolve(null),
    onChange: () => () => {},
    write: async () => ({ ok: false as const, reason: 'no files host is attached' }),
};

export const NO_TERMINALS: GenieBridge['terminals'] = {
    open: () => Promise.reject(new Error('no terminal engine is attached')),
    write: () => {},
    resize: () => {},
    close: () => {},
    list: () => Promise.resolve([]),
    attach: () => Promise.resolve(null),
    onData: () => () => {},
    onExit: () => () => {},
};

/**
 * WHAT THE PRELOAD EXPOSES: the remaining native window ports. Protocol reads and patch watches are assembled by
 * {@link pageBridge}; an agent's ledger is rebuilt once in the page, never copied whole across contextBridge per event.
 */
/**
 * A SIGN-IN's answer (Tynn #896): genie-host started the provider's own login. This machine's window is opened by the
 * host; another machine's window opens its own on `route` with `ticket`.
 */
export type SignInResult = { ok: true; terminalId?: string; route?: string; ticket?: string } | { ok: false; reason: string; needs?: NeedsTool };

export type PreloadBridge = Omit<GenieBridge, 'snapshot' | 'subscribe' | 'agentDetail' | 'subscribeAgent' | 'workspaces' | 'agents' | 'localProtocol' | 'host' | 'features' | 'openAgent' | 'stopAgent' | 'resumeLimit' | 'cancelTurn' | 'prompt' | 'resolvePrompt' | 'answerApproval' | 'addAgent' | 'takeOver' | 'providerLogin' | 'switchAccount' | 'updates' | 'activity' | 'activityLog' | 'councils' | 'pins' | 'compliance' | 'deploy' | 'onHeadroom' | 'accountRetry' | 'accounts' | 'accountsAct' | 'keepAccountKey' | 'dismissSwitchOffer' | 'appInbox' | 'deviceLink' | 'tynnNetwork' | 'files' | 'repo' | 'chatDrafts' | 'artboard' | 'terminals' | 'marketplace' | 'gapps' | 'chooseProviderProgram' | 'scratchTerminal' | 'elevation'> & {
    files: Omit<GenieBridge['files'], import('./local-files-client.js').FilesProtocolKey>;
    features: Omit<GenieBridge['features'], 'snapshot' | 'subscribe' | 'soundData' | 'act' | 'picked'>;
    tynnNetwork?: Omit<TynnNetworkBridge, keyof LocalOwnerBridge['tynnNetwork']>;
    workspaces: Omit<GenieBridge['workspaces'], WorkspaceProtocolKey>;
};

const pageBridges = new WeakMap<PreloadBridge, GenieBridge>();

/** The preload's bridge as the page uses it: one per window, so each agent has ONE receiver however many views watch it. */
/**
 * The Tynn tab's host over a bridge (genie#1295): its read and actions, and — where the bridge can — its live board (row
 * B4; a remote host has neither, and its tab is simply not live). Undefined when the bridge has no Tynn tab. Build it once
 * per bridge (App memoises it): the tab keys its read and its live subscription on this object.
 */
export function tynnBoardHostOf(bridge: GenieBridge | undefined): TynnTabHost | undefined {
    const ws = bridge?.workspaces;
    if (!ws?.tynnBoard || !ws.tynnBoardAction) return undefined;
    const read = ws.tynnBoard;
    const act = ws.tynnBoardAction;
    const changes = ws.tynnBoardChanges;
    const watch = ws.tynnBoardWatch;
    const page = ws.tynnPage;
    const pageAct = ws.tynnPageAction;
    const featuresWatch = ws.tynnFeaturesWatch;
    return {
        read: (id, scope) => read(id, scope),
        act: (id, input) => act(id, input),
        ...(page ? { page: (id: string, p: TynnPage, query: TynnPageQuery) => page(id, p, query) } : {}),
        ...(page && pageAct ? { pageAct: (id: string, input: TynnPageActionInput) => pageAct(id, input) } : {}),
        ...(page && featuresWatch ? { featuresWatch: (id: string, listener: (signal: BoardLiveSignal) => void) => featuresWatch(id, listener) } : {}),
        ...(changes && watch ? {
            changes: (id: string, scope: BoardScope, cursor: string, ids: readonly string[]) => changes(id, scope, cursor, ids),
            watch: (id: string, listener: (signal: BoardLiveSignal) => void) => watch(id, listener),
        } : {}),
    };
}

/**
 * The Tynn tab's Issues host over a bridge (genie#1295 I1): its read and actions, and — where the bridge can — its live
 * queue. Undefined when the bridge has no Issues. Build it once per bridge (App memoises it), as the board's.
 */
export function tynnIssuesHostOf(bridge: GenieBridge | undefined): TynnIssuesHost | undefined {
    const ws = bridge?.workspaces;
    if (!ws?.tynnIssues || !ws.tynnIssueAction) return undefined;
    const read = ws.tynnIssues;
    const act = ws.tynnIssueAction;
    const changes = ws.tynnIssueChanges;
    const watch = ws.tynnIssuesWatch;
    return {
        read: (id, filters) => read(id, filters),
        act: (id, input) => act(id, input),
        ...(changes && watch ? {
            changes: (id: string, filters: Partial<IssueFilters>, cursor: string, ids: readonly string[]) => changes(id, filters, cursor, ids),
            watch: (id: string, listener: (signal: BoardLiveSignal) => void) => watch(id, listener),
        } : {}),
    };
}

export function pageBridge(preload: PreloadBridge): GenieBridge {
    const known = pageBridges.get(preload);
    if (known !== undefined) return known;
    const local = localSession(typeof window === 'undefined' ? undefined : window.genieLocalProtocol);
    const views = new AgentDetailViews<Omit<AgentDetail, 'rows'>, TimedEvent>(local.agentWire);
    const bridge: GenieBridge = { ...preload, workspaces: { ...preload.workspaces, ...local.workspaces }, agents: local.agents, localProtocol: local.control,
        updates: local.updates, tynnRecheck: local.tynnRecheck, activity: local.activity, activityLog: local.activityLog, councils: local.councils, pins: local.pins, compliance: local.compliance, deploy: local.deploy, access: local.access, contacts: local.contacts, onHeadroom: local.onHeadroom, accountRetry: local.accountRetry,
        accounts: local.accounts, accountsAct: local.accountsAct, keepAccountKey: local.keepAccountKey, dismissSwitchOffer: local.dismissSwitchOffer,
        crashReport: local.crashReport,
        chooseProviderProgram: local.chooseProviderProgram,
        scratchTerminal: local.scratchTerminal,
        marketplace: local.marketplace,
        gapps: local.gapps,
        appInbox: local.owner.appInbox,
        // A channel to another machine is the window's session's (Tynn #941, 2f-2); a pasted link (openLink) stays native.
        deviceLink: local.owner.deviceLink,
        tynnNetwork: { ...preload.tynnNetwork!, ...local.owner.tynnNetwork },
        files: { ...preload.files, ...local.files }, repo: local.repo, chatDrafts: local.chatDrafts, artboard: local.artboard,
        ...local.agentCommands,
        ...local.reads,
        terminals: local.terminals, host: local.host, features: { ...preload.features, ...local.features }, elevation: local.elevation,
        subscribeAgent: (agentId, onChange) => views.subscribe(agentId, onChange) };
    pageBridges.set(preload, bridge);
    if (typeof window !== 'undefined' && window.genieTestMode === true) window.genieTest = bridge;
    return bridge;
}

/** What a native probe reads of a window's connection to another machine: who the host says it is, and its calls. */
export interface ProbedRemote { readonly bridge: GenieBridge; state(): { readonly connected: boolean; readonly isOwner: boolean; readonly workspaceId: string | null } }
/** Gives that connection to a main-enabled native probe, and to nothing else; `null` takes it back. */
export function probeRemote(client: ProbedRemote | null): void {
    if (typeof window !== 'undefined' && window.genieTestMode === true) window.genieTestRemote = client ?? undefined;
}

declare global {
    interface Window {
        /** Immutable preload value supplied by main's GENIE_PAGE_PROBE flag. */
        readonly genieTestMode?: boolean;
        /** The app's same local bridge, exposed only for a main-enabled native probe. */
        genieTest?: GenieBridge;
        /** The same for a window of ANOTHER machine: its connection to that host. `genieTest` there is still this machine's own Genie. */
        genieTestRemote?: ProbedRemote | undefined;
        /**
         * Present only in the real app. It is optional on purpose: a renderer that assumes a
         * bridge cannot be rendered in a test, and the surfaces are then only ever checked by
         * launching the app — which is exactly how four releases shipped unexamined.
         */
        genie?: PreloadBridge;
    }
}

/**
 * The snapshot a surface starts from before the bridge has answered.
 *
 * **Everything unknowable is `null`, and `agents` is empty with `workspaces` empty too.** This
 * is the state that renders skeletons, and it is deliberately NOT "zero agents in zero
 * workspaces": *"No agents"* and *"we have not heard yet"* are different claims, and first
 * paint must make the second one.
 */
export const EMPTY_SNAPSHOT: GenieSnapshot = {
    agents: [],
    workspaces: null,
    deckItems: null,
    signals: { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false },
    workstation: null,
};
